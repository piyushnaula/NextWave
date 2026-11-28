import { Injectable, Logger } from '@nestjs/common';
import { decide, Decision, StoredElementMeta } from '@nextwave/canvas-core';
import {
  CANVAS_LIMITS,
  CanvasActivityRow,
  CanvasElement,
  CanvasElementInfo,
  CanvasErasedGroup,
  CanvasHostOpen,
  CanvasMode,
  CanvasPerson,
  CanvasRejectReason,
  CanvasState,
  CanvasStats,
  CanvasUpdateAck,
  ErrorCode,
  Ev,
  Rooms,
  withUsableIndex,
} from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AuditService } from '../../audit/audit.service';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { StorageService } from '../../storage/storage.service';
import { MeetingsService } from '../meetings/meetings.service';
import {
  compactLog,
  elementLabel,
  groupErased,
  LogRow,
  renderActivity,
  sanitizeElement,
} from './canvas.logic';
import { CanvasStore, ElementWrite, LogEntry, StoredElement } from './canvas.store';
import { FeatureFlagsService } from '../../policy/feature-flags.service';

const CAS_RETRIES = 3;
const FLUSH_BATCH = 1000;

export interface BoardRef {
  boardId: string;
  meetingId: string;
  hostId: string;
}

/**
 * Shared canvas (ADR-0002). The server is the only judge: every incoming element goes through
 * canvas-core `decide()` against the live copy in Redis, and accepted changes are written with
 * a compare-and-set on the element version, so concurrent edits resolve as first-writer-wins and
 * every screen converges on the same board.
 */
@Injectable()
export class CanvasService {
  private readonly logger = new Logger(CanvasService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: CanvasStore,
    private readonly meetings: MeetingsService,
    private readonly realtime: RealtimeService,
    private readonly rate: RateLimitService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly flags: FeatureFlagsService,
  ) {}

  // ── board + access ──

  /** Board for a live meeting the user may join; loads it into Redis on first use. */
  async open(
    user: AuthUser,
    meetingId: string,
  ): Promise<BoardRef & { title: string; hostName: string }> {
    const m = await this.meetings.loadMeeting(meetingId);
    await this.meetings.decide(user, m);
    if (m.status !== 'LIVE')
      throw AppError.conflict(
        ErrorCode.MEETING_NOT_STARTED,
        m.status === 'ENDED' ? 'This meeting has ended.' : 'The meeting has not started yet.',
      );
    // Many people open the canvas at once when the host says "look at the board": create-or-get must not race.
    const board = await this.prisma.canvasBoard
      .upsert({ where: { meetingId }, create: { meetingId, mode: m.canvasMode }, update: {} })
      .catch((err: unknown) => {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
          return this.prisma.canvasBoard.findUniqueOrThrow({ where: { meetingId } });
        throw err;
      });
    await this.ensureLoaded(board.id, meetingId, m.hostId);
    return {
      boardId: board.id,
      meetingId,
      hostId: m.hostId,
      title: m.title,
      hostName: m.host.name,
    };
  }

  private async ensureLoaded(boardId: string, meetingId: string, hostId: string) {
    for (let i = 0; i < 50; i++) {
      if (await this.store.isLoaded(boardId)) return;
      if (await this.store.tryLoadLock(boardId)) {
        const board = await this.prisma.canvasBoard.findUniqueOrThrow({
          where: { id: boardId },
          include: { elements: true, blocked: { select: { userId: true } } },
        });
        await this.store.load(boardId, {
          meta: { meetingId, hostId, mode: board.mode },
          seq: board.lastSeq,
          elements: board.elements.map((e) => ({
            el: e.data as CanvasElement,
            ownerId: e.ownerId,
            updatedBy: e.updatedBy,
            at: e.updatedAt.toISOString(),
            deletedBy: e.deletedBy,
          })),
          blocked: board.blocked.map((b) => b.userId),
        });
        return;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw AppError.conflict(ErrorCode.CONFLICT, 'The board is still loading. Try again.');
  }

  /** For socket handlers: the board ref without re-running the meeting access check (done at join). */
  async ref(meetingId: string): Promise<BoardRef> {
    const board = await this.prisma.canvasBoard.findUnique({
      where: { meetingId },
      select: { id: true },
    });
    if (!board || !(await this.store.isLoaded(board.id)))
      throw AppError.notFound('Board not found.');
    const meta = await this.store.meta(board.id);
    return { boardId: board.id, meetingId, hostId: meta.hostId! };
  }

  /**
   * The host opened or left the board. Students still in the video view get (or lose) the
   * "open the canvas" prompt; repeats (reconnects, a second tab) are not announced again.
   */
  async hostPresence(user: AuthUser, ref: BoardRef, open: boolean, hostName: string | null = null) {
    if (user.id !== ref.hostId) return;
    if (!(await this.store.setHostOnBoard(ref.meetingId, open))) return;
    const payload: CanvasHostOpen = { meetingId: ref.meetingId, open, hostName };
    this.realtime.toRoom(Rooms.meeting(ref.meetingId), Ev.canvasHostOpen, payload);
  }

  /** For the `meeting:join` ack: a student joining late is asked too while the host is on the board. */
  async hostOnBoard(meetingId: string) {
    return this.store.hostOnBoard(meetingId);
  }

  private assertHost(user: AuthUser, ref: BoardRef) {
    if (user.id !== ref.hostId) throw AppError.forbidden('Only the host can do this.');
  }

  async state(user: AuthUser, meetingId: string): Promise<CanvasState & { boardId: string }> {
    // Kill switch: joining and every board change stop; recaps and replays stay readable.
    await this.flags.assertOn('canvas');
    const b = await this.open(user, meetingId);
    const [meta, seq, all, blocked] = await Promise.all([
      this.store.meta(b.boardId),
      this.store.seq(b.boardId),
      this.store.all(b.boardId),
      this.store.blocked(b.boardId),
    ]);
    const ids = new Set<string>([b.hostId, ...all.map((s) => s.ownerId), ...blocked]);
    const joined = await this.prisma.meetingPresenceEvent.findMany({
      where: { meetingId },
      select: { userId: true },
      distinct: ['userId'],
    });
    for (const j of joined) ids.add(j.userId);
    ids.add(user.id);
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, name: true },
    });
    const lastClear = meta.lastClear
      ? (JSON.parse(meta.lastClear) as { seq: number; ids: string[] })
      : null;
    return {
      boardId: b.boardId,
      meetingId,
      title: b.title,
      hostId: b.hostId,
      hostName: b.hostName,
      mode: meta.mode as CanvasMode,
      seq,
      // Boards stored before index validation may hold a malformed key: never hand it out.
      elements: all.map((s) => withUsableIndex(s.el)),
      blocked,
      people: Object.fromEntries(users.map((u) => [u.id, u.name])),
      lastClear: lastClear ? { seq: lastClear.seq, count: lastClear.ids.length } : null,
    };
  }

  // ── element updates ──

  /**
   * Judges each element and applies the accepted ones. Returns the ack for the sender and the
   * accepted elements to broadcast. A version that moved between our read and the write is
   * re-read and re-judged (which then reports STALE: first writer wins).
   */
  async update(user: AuthUser, ref: BoardRef, elements: CanvasElement[]) {
    await this.flags.assertOn('canvas');
    const ack: CanvasUpdateAck = { accepted: [], reverts: [], dropped: false };
    const hit = await this.rate.hit(`cv:upd:${user.id}`, 1);
    if (hit.count > CANVAS_LIMITS.updatesPerSecond)
      return { ack: { ...ack, dropped: true }, broadcast: [] as CanvasElement[], rejections: [] };
    if (JSON.stringify(elements).length > CANVAS_LIMITS.messageBytes)
      throw AppError.badRequest(ErrorCode.VALIDATION, 'Too much at once.');

    const broadcast: CanvasElement[] = [];
    const rejections: {
      elementId: string;
      ownerId: string | null;
      reason: string;
      action?: string;
      type: string;
    }[] = [];
    const meta = await this.store.meta(ref.boardId);
    const blocked = await this.store.isBlocked(ref.boardId, user.id);
    const seen = new Set<string>();
    for (const incoming of elements) {
      if (seen.has(incoming.id)) continue; // last copy in a batch wins on the client anyway
      seen.add(incoming.id);
      let done = false;
      for (let attempt = 0; attempt < CAS_RETRIES && !done; attempt++) {
        const stored = (await this.store.get(ref.boardId, [incoming.id])).get(incoming.id) ?? null;
        const metaOf: StoredElementMeta | null = stored
          ? { ownerId: stored.ownerId, version: stored.el.version, isDeleted: stored.el.isDeleted }
          : null;
        let d: Decision = decide(metaOf, incoming, {
          actorId: user.id,
          hostId: ref.hostId,
          mode: meta.mode as CanvasMode,
          blocked,
        });
        // Board size cap: refuse new elements on a full board (protects Redis and every client).
        if (
          d.accept &&
          !stored &&
          (await this.store.count(ref.boardId)) >= CANVAS_LIMITS.elementsPerBoard
        )
          d = { accept: false, reason: CanvasRejectReason.NO_DRAW_PERMISSION, action: 'CREATE' };
        const ownerId = stored?.ownerId ?? user.id;
        const sanitized = d.accept ? sanitizeElement(incoming, ownerId) : null;
        const clean = sanitized?.ok ? sanitized.element : null;
        if (d.accept && clean) {
          const now = new Date().toISOString();
          const next: StoredElement = {
            el: clean,
            ownerId,
            updatedBy: user.id,
            at: now,
            deletedBy: clean.isDeleted ? (stored?.el.isDeleted ? stored.deletedBy : user.id) : null,
            clearedBySeq: clean.isDeleted ? (stored?.clearedBySeq ?? null) : null,
          };
          const seq = await this.store.apply(
            ref.boardId,
            [{ id: incoming.id, expected: metaOf?.version ?? -1, stored: next }],
            {
              elementId: incoming.id,
              actorId: user.id,
              action: d.action,
              version: clean.version,
              reason: null,
              data: {
                type: clean.type,
                ownerId,
                fromVersion: metaOf?.version ?? null,
                label:
                  d.action === 'CREATE'
                    ? elementLabel(clean as { type: string; text?: unknown })
                    : undefined,
              },
              at: now,
            },
          );
          if (seq === -1) continue; // lost the race: re-read and judge again
          ack.accepted.push({ id: incoming.id, version: clean.version, seq });
          broadcast.push(clean);
          done = true;
        } else {
          const reason: string = !d.accept
            ? d.reason
            : sanitized && !sanitized.ok
              ? sanitized.reason
              : 'TOO_LARGE';
          await this.store.apply(ref.boardId, [], {
            elementId: incoming.id,
            actorId: user.id,
            action: 'REJECTED',
            version: incoming.version,
            reason,
            data: {
              action: d.accept ? undefined : d.action,
              type: stored?.el.type ?? incoming.type,
              ownerId: stored?.ownerId ?? null,
            },
            at: new Date().toISOString(),
          });
          if (stored) await this.store.noteRejection(ref.boardId, incoming.id, user.id);
          // Take back the server copy; a refused new element comes back deleted so it disappears.
          ack.reverts.push({
            // Never echo a malformed index back: it would break the sender's scene the same way.
            element: withUsableIndex(
              stored ? stored.el : ({ ...incoming, isDeleted: true } as CanvasElement),
            ),
            reason,
            ownerId: stored?.ownerId ?? null,
          });
          rejections.push({
            elementId: incoming.id,
            ownerId: stored?.ownerId ?? null,
            reason,
            action: d.accept ? undefined : d.action,
            type: stored?.el.type ?? incoming.type,
          });
          done = true;
        }
      }
      if (!done) {
        const stored = (await this.store.get(ref.boardId, [incoming.id])).get(incoming.id);
        if (stored)
          ack.reverts.push({
            element: withUsableIndex(stored.el),
            reason: 'STALE',
            ownerId: stored.ownerId,
          });
      }
    }
    return { ack, broadcast, rejections };
  }

  // ── host operations ──

  private async applyBatch(
    ref: BoardRef,
    build: (all: StoredElement[]) => ElementWrite[],
    log: (n: number) => Omit<LogEntry, 'seq'>,
  ): Promise<{ seq: number; elements: CanvasElement[] }> {
    for (let attempt = 0; attempt < CAS_RETRIES; attempt++) {
      const writes = build(await this.store.all(ref.boardId));
      if (!writes.length) return { seq: await this.store.seq(ref.boardId), elements: [] };
      const seq = await this.store.apply(ref.boardId, writes, log(writes.length));
      if (seq !== -1) return { seq, elements: writes.map((w) => w.stored.el) };
    }
    throw AppError.conflict(ErrorCode.CONFLICT, 'The board is busy. Try again.');
  }

  private bump(el: CanvasElement, patch: Partial<CanvasElement>): CanvasElement {
    return {
      ...el,
      ...patch,
      version: el.version + 1,
      versionNonce: Math.floor(Math.random() * 2 ** 31),
      updated: Date.now(),
    } as CanvasElement;
  }

  async setMode(user: AuthUser, ref: BoardRef, mode: CanvasMode) {
    this.assertHost(user, ref);
    await this.store.setMeta(ref.boardId, { mode });
    // The meeting keeps the current mode too, so the video view's chip and the next open agree.
    await this.prisma.$transaction([
      this.prisma.canvasBoard.update({ where: { id: ref.boardId }, data: { mode } }),
      this.prisma.meeting.update({ where: { id: ref.meetingId }, data: { canvasMode: mode } }),
    ]);
    const seq = await this.store.apply(ref.boardId, [], {
      elementId: null,
      actorId: user.id,
      action: 'MODE_CHANGE',
      version: null,
      reason: null,
      data: { mode },
      at: new Date().toISOString(),
    });
    // One emit to both rooms: a socket in both gets it once (Socket.IO de-duplicates).
    this.realtime.toRoom([Rooms.board(ref.boardId), Rooms.meeting(ref.meetingId)], Ev.canvasMode, {
      meetingId: ref.meetingId,
      mode,
      seq,
    });
    return { mode, seq };
  }

  async setBlocked(user: AuthUser, ref: BoardRef, targetId: string, blocked: boolean) {
    this.assertHost(user, ref);
    if (targetId === ref.hostId)
      throw AppError.badRequest(ErrorCode.VALIDATION, 'The host cannot be blocked.');
    const exists = await this.prisma.user.count({ where: { id: targetId, orgId: user.orgId } });
    if (!exists) throw AppError.notFound('Person not found.');
    await this.store.setBlocked(ref.boardId, targetId, blocked);
    if (blocked)
      await this.prisma.canvasBlockedUser.upsert({
        where: { boardId_userId: { boardId: ref.boardId, userId: targetId } },
        create: { boardId: ref.boardId, userId: targetId, blockedBy: user.id },
        update: {},
      });
    else
      await this.prisma.canvasBlockedUser.deleteMany({
        where: { boardId: ref.boardId, userId: targetId },
      });
    const seq = await this.store.apply(ref.boardId, [], {
      elementId: null,
      actorId: user.id,
      action: blocked ? 'BLOCK_USER' : 'UNBLOCK_USER',
      version: null,
      reason: null,
      data: { userId: targetId },
      at: new Date().toISOString(),
    });
    this.realtime.toRoom(Rooms.board(ref.boardId), Ev.canvasBlocked, {
      meetingId: ref.meetingId,
      userId: targetId,
      blocked,
      seq,
    });
    return { blocked, seq };
  }

  /** Clear board: snapshot to storage, then one atomic soft-delete of every live element. */
  async clear(user: AuthUser, ref: BoardRef) {
    this.assertHost(user, ref);
    await this.flags.assertOn('canvas');
    const before = await this.store.all(ref.boardId);
    const seqNow = await this.store.seq(ref.boardId);
    const key = `canvas/${ref.boardId}/clear-${seqNow}-${Date.now()}.json`;
    await this.storage
      .put(key, JSON.stringify(before.map((s) => s.el)), 'application/json')
      .catch((e) => this.logger.warn(`snapshot upload failed: ${(e as Error).message}`));
    const now = new Date().toISOString();
    const res = await this.applyBatch(
      ref,
      (all) =>
        all
          .filter((s) => !s.el.isDeleted)
          .map((s) => ({
            id: s.el.id,
            expected: s.el.version,
            stored: {
              ...s,
              el: this.bump(s.el, { isDeleted: true }),
              updatedBy: user.id,
              at: now,
              deletedBy: user.id,
              clearedBySeq: seqNow + 1,
            },
          })),
      (n) => ({
        elementId: null,
        actorId: user.id,
        action: 'CLEAR',
        version: null,
        reason: null,
        data: { count: n, snapshot: key },
        at: now,
      }),
    );
    const ids = res.elements.map((e) => e.id);
    await this.store.setMeta(ref.boardId, { lastClear: JSON.stringify({ seq: res.seq, ids }) });
    await this.prisma.canvasSnapshot.create({
      data: {
        boardId: ref.boardId,
        seq: res.seq,
        kind: 'CLEAR',
        storageKey: key,
        createdBy: user.id,
      },
    });
    await this.audit.log({
      actorId: user.id,
      action: 'canvas.clear',
      entityType: 'canvas_board',
      entityId: ref.boardId,
      summary: `Board cleared (${ids.length} hidden, snapshot saved)`,
      after: { seq: res.seq, count: ids.length, snapshot: key },
    });
    this.realtime.toRoom(Rooms.board(ref.boardId), Ev.canvasUpdate, {
      meetingId: ref.meetingId,
      seq: res.seq,
      elements: res.elements,
      action: 'CLEAR',
      actorId: user.id,
    });
    this.realtime.toRoom(Rooms.board(ref.boardId), Ev.canvasClear, {
      meetingId: ref.meetingId,
      seq: res.seq,
      count: ids.length,
    });
    return { seq: res.seq, count: ids.length };
  }

  /** Undo the last clear: restore exactly the elements it hid that are still hidden. */
  async undoClear(user: AuthUser, ref: BoardRef) {
    this.assertHost(user, ref);
    await this.flags.assertOn('canvas');
    const meta = await this.store.meta(ref.boardId);
    if (!meta.lastClear) throw AppError.conflict(ErrorCode.CONFLICT, 'There is no clear to undo.');
    const last = JSON.parse(meta.lastClear) as { seq: number; ids: string[] };
    const ids = new Set(last.ids);
    const now = new Date().toISOString();
    const res = await this.applyBatch(
      ref,
      (all) =>
        all
          .filter((s) => ids.has(s.el.id) && s.el.isDeleted)
          .map((s) => ({
            id: s.el.id,
            expected: s.el.version,
            stored: {
              ...s,
              el: this.bump(s.el, { isDeleted: false }),
              updatedBy: user.id,
              at: now,
              deletedBy: null,
              clearedBySeq: null,
            },
          })),
      (n) => ({
        elementId: null,
        actorId: user.id,
        action: 'UNDO_CLEAR',
        version: null,
        reason: null,
        data: { count: n },
        at: now,
      }),
    );
    await this.store.redis.hdel(this.store.keys(ref.boardId).meta, 'lastClear');
    await this.audit.log({
      actorId: user.id,
      action: 'canvas.undo_clear',
      entityType: 'canvas_board',
      entityId: ref.boardId,
      summary: `Clear undone (${res.elements.length} back)`,
      after: { seq: res.seq, count: res.elements.length },
    });
    this.realtime.toRoom(Rooms.board(ref.boardId), Ev.canvasUpdate, {
      meetingId: ref.meetingId,
      seq: res.seq,
      elements: res.elements,
      action: 'UNDO_CLEAR',
      actorId: user.id,
    });
    this.realtime.toRoom(Rooms.board(ref.boardId), Ev.canvasUndoClear, {
      meetingId: ref.meetingId,
      seq: res.seq,
      count: res.elements.length,
    });
    return { seq: res.seq, count: res.elements.length };
  }

  async restore(user: AuthUser, ref: BoardRef, elementIds: string[]) {
    this.assertHost(user, ref);
    await this.flags.assertOn('canvas');
    const ids = new Set(elementIds);
    const now = new Date().toISOString();
    const res = await this.applyBatch(
      ref,
      (all) =>
        all
          .filter((s) => ids.has(s.el.id) && s.el.isDeleted)
          .map((s) => ({
            id: s.el.id,
            expected: s.el.version,
            stored: {
              ...s,
              el: this.bump(s.el, { isDeleted: false }),
              updatedBy: user.id,
              at: now,
              deletedBy: null,
              clearedBySeq: null,
            },
          })),
      (n) => ({
        elementId: n === 1 ? elementIds[0]! : null,
        actorId: user.id,
        action: 'RESTORE',
        version: null,
        reason: null,
        data: { count: n },
        at: now,
      }),
    );
    if (res.elements.length)
      this.realtime.toRoom(Rooms.board(ref.boardId), Ev.canvasUpdate, {
        meetingId: ref.meetingId,
        seq: res.seq,
        elements: res.elements,
        action: 'RESTORE',
        actorId: user.id,
      });
    return { seq: res.seq, restored: res.elements.length };
  }

  // ── host read APIs (REST) ──

  /** Host (or admin) view of a board, live or ended. */
  private async hostBoard(user: AuthUser, meetingId: string) {
    const m = await this.meetings.loadMeeting(meetingId);
    if (m.host.orgId !== user.orgId || (m.hostId !== user.id && user.role !== 'ADMIN'))
      throw AppError.notFound('Meeting not found.');
    const board = await this.prisma.canvasBoard.findUnique({ where: { meetingId } });
    if (!board) throw AppError.notFound('This meeting has no canvas yet.');
    await this.flush(board.id).catch(() => undefined);
    return { board, meeting: m };
  }

  private async names(ids: (string | null | undefined)[]) {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = await this.prisma.user.findMany({
      where: { id: { in: uniq } },
      select: { id: true, name: true },
    });
    const map = new Map(rows.map((r) => [r.id, r.name]));
    return (id: string | null | undefined) => (id ? (map.get(id) ?? 'Someone') : 'Someone');
  }

  /** Elements: live copy when the board is loaded, else the flushed Postgres copy. */
  private async elementsOf(boardId: string): Promise<StoredElement[]> {
    if (await this.store.isLoaded(boardId)) return this.store.all(boardId);
    const rows = await this.prisma.canvasElement.findMany({ where: { boardId } });
    return rows.map((e) => ({
      el: e.data as CanvasElement,
      ownerId: e.ownerId,
      updatedBy: e.updatedBy,
      at: e.updatedAt.toISOString(),
      deletedBy: e.deletedBy,
    }));
  }

  async elementInfo(
    user: AuthUser,
    meetingId: string,
    elementId: string,
  ): Promise<CanvasElementInfo> {
    const { board } = await this.hostBoard(user, meetingId);
    const s = (await this.elementsOf(board.id)).find((x) => x.el.id === elementId);
    if (!s) throw AppError.notFound('Element not found.');
    const loaded = await this.store.isLoaded(board.id);
    const rej = loaded
      ? await this.store.rejections(board.id, elementId)
      : await this.prisma.canvasChange
          .findMany({
            where: { boardId: board.id, elementId, action: 'REJECTED' },
            select: { actorId: true },
          })
          .then((r) => ({ count: r.length, actors: [...new Set(r.map((x) => x.actorId))] }));
    const name = await this.names([s.ownerId, s.updatedBy, ...rej.actors]);
    return {
      id: elementId,
      type: s.el.type,
      version: s.el.version,
      isDeleted: s.el.isDeleted,
      owner: { id: s.ownerId, name: name(s.ownerId) },
      lastEditor: { id: s.updatedBy, name: name(s.updatedBy), at: s.at },
      blockedTries: { count: rej.count, names: rej.actors.map((a) => name(a)) },
    };
  }

  async activity(
    user: AuthUser,
    meetingId: string,
    q: { filter: 'all' | 'undone'; beforeSeq?: number; limit: number },
  ): Promise<{ rows: CanvasActivityRow[]; nextBeforeSeq: number | null }> {
    const { board } = await this.hostBoard(user, meetingId);
    const rows = await this.prisma.canvasChange.findMany({
      where: {
        boardId: board.id,
        ...(q.filter === 'undone' ? { action: 'REJECTED' } : {}),
        ...(q.beforeSeq ? { seq: { lt: q.beforeSeq } } : {}),
      },
      orderBy: { seq: 'desc' },
      take: q.limit,
    });
    const logRows: LogRow[] = rows.map((r) => ({
      seq: r.seq,
      at: r.at,
      action: r.action,
      actorId: r.actorId,
      elementId: r.elementId,
      version: r.version,
      reason: r.reason,
      data: (r.data ?? null) as Record<string, unknown> | null,
    }));
    const name = await this.names([
      ...rows.map((r) => r.actorId),
      ...rows.flatMap((r) => [
        (r.data as { ownerId?: string } | null)?.ownerId,
        (r.data as { userId?: string } | null)?.userId,
      ]),
    ]);
    return {
      rows: renderActivity(logRows, name, user.id),
      nextBeforeSeq: rows.length === q.limit ? rows.at(-1)!.seq : null,
    };
  }

  async erased(user: AuthUser, meetingId: string): Promise<CanvasErasedGroup[]> {
    const { board } = await this.hostBoard(user, meetingId);
    const items = (await this.elementsOf(board.id)).filter(
      (s) => s.el.isDeleted && !s.clearedBySeq,
    );
    const name = await this.names(items.flatMap((s) => [s.ownerId, s.deletedBy]));
    return groupErased(
      items.map((s) => ({
        id: s.el.id,
        type: s.el.type,
        text: (s.el as { text?: unknown }).text,
        ownerId: s.ownerId,
        deletedBy: s.deletedBy ?? null,
        at: s.at,
      })),
      name,
      user.id,
    );
  }

  async stats(user: AuthUser, meetingId: string): Promise<CanvasStats> {
    const { board } = await this.hostBoard(user, meetingId);
    const [els, undone, blocked, fresh] = await Promise.all([
      this.elementsOf(board.id),
      this.prisma.canvasChange.count({ where: { boardId: board.id, action: 'REJECTED' } }),
      this.prisma.canvasBlockedUser.count({ where: { boardId: board.id } }),
      this.prisma.canvasBoard.findUniqueOrThrow({
        where: { id: board.id },
        select: { lastSeq: true },
      }),
    ]);
    return {
      changes: fresh.lastSeq,
      elements: els.filter((s) => !s.el.isDeleted).length,
      erased: els.filter((s) => s.el.isDeleted).length,
      undone,
      blocked,
    };
  }

  /** "Who can draw": everyone who joined the meeting or drew, with their blocked state. */
  async people(user: AuthUser, meetingId: string): Promise<CanvasPerson[]> {
    const { board, meeting } = await this.hostBoard(user, meetingId);
    const [joined, owners, blocked] = await Promise.all([
      this.prisma.meetingPresenceEvent.findMany({
        where: { meetingId },
        select: { userId: true },
        distinct: ['userId'],
      }),
      this.prisma.canvasElement.findMany({
        where: { boardId: board.id },
        select: { ownerId: true },
        distinct: ['ownerId'],
      }),
      this.prisma.canvasBlockedUser.findMany({
        where: { boardId: board.id },
        select: { userId: true },
      }),
    ]);
    const blockedSet = new Set(blocked.map((b) => b.userId));
    const ids = [
      ...new Set([...joined.map((j) => j.userId), ...owners.map((o) => o.ownerId), ...blockedSet]),
    ].filter((id) => id !== meeting.hostId);
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return users.map((u) => ({ userId: u.id, name: u.name, blocked: blockedSet.has(u.id) }));
  }

  // ── persistence ──

  /** Redis → Postgres: compacted log rows and the latest copy of every touched element. */
  async flush(boardId: string): Promise<number> {
    if (!(await this.store.lockFlush(boardId))) return 0;
    try {
      let written = 0;
      const entries = await this.store.readLog(boardId, FLUSH_BATCH);
      if (entries.length) {
        const kept = compactLog(entries);
        await this.prisma.canvasChange.createMany({
          data: kept.map((e) => ({
            boardId,
            seq: e.seq,
            elementId: e.elementId,
            actorId: e.actorId,
            action: e.action as never,
            version: e.version,
            reason: e.reason,
            data: (e.data ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            at: new Date(e.at),
          })),
          skipDuplicates: true,
        });
        await this.store.trimLog(boardId, entries.length);
        written += kept.length;
      }
      const dirty = await this.store.popDirty(boardId, FLUSH_BATCH);
      if (dirty.length) {
        const rows = await this.store.get(boardId, dirty);
        await this.prisma.$transaction(
          [...rows.values()].map((s) =>
            this.prisma.canvasElement.upsert({
              where: { boardId_elementId: { boardId, elementId: s.el.id } },
              create: {
                boardId,
                elementId: s.el.id,
                ownerId: s.ownerId,
                type: s.el.type,
                version: s.el.version,
                data: s.el as Prisma.InputJsonValue,
                isDeleted: s.el.isDeleted,
                deletedBy: s.deletedBy ?? null,
                updatedBy: s.updatedBy,
              },
              update: {
                version: s.el.version,
                data: s.el as Prisma.InputJsonValue,
                isDeleted: s.el.isDeleted,
                deletedBy: s.deletedBy ?? null,
                updatedBy: s.updatedBy,
                type: s.el.type,
              },
            }),
          ),
        );
        written += dirty.length;
      }
      const seq = await this.store.seq(boardId);
      if (seq)
        await this.prisma.canvasBoard.updateMany({
          where: { id: boardId, lastSeq: { lt: seq } },
          data: { lastSeq: seq },
        });
      if (!(await this.store.pendingWork(boardId))) await this.store.deactivate(boardId);
      return written;
    } finally {
      await this.store.unlockFlush(boardId);
    }
  }

  async flushAll() {
    let n = 0;
    for (const b of await this.store.activeBoards())
      n += await this.flush(b).catch(
        (e) => (this.logger.warn(`flush ${b}: ${(e as Error).message}`), 0),
      );
    return n;
  }

  /** Meeting ended: final flush, FINAL snapshot for the recap, then free the live board. */
  async finalize(meetingId: string) {
    await this.store.setHostOnBoard(meetingId, false);
    const board = await this.prisma.canvasBoard.findUnique({ where: { meetingId } });
    if (!board || !(await this.store.isLoaded(board.id))) return;
    // A failed flush must not stop the snapshot and the clean-up below: the board would otherwise
    // stay in memory for good with no recap. The snapshot is taken from the live copy anyway.
    try {
      for (let i = 0; i < 20 && (await this.store.pendingWork(board.id)); i++)
        await this.flush(board.id);
    } catch (err) {
      this.logger.error(`canvas ${board.id}: final flush failed: ${(err as Error).message}`);
    }
    const els = await this.store.all(board.id);
    const seq = await this.store.seq(board.id);
    const key = `canvas/${board.id}/final-${seq}.json`;
    await this.storage
      .put(
        key,
        JSON.stringify(els.filter((s) => !s.el.isDeleted).map((s) => s.el)),
        'application/json',
      )
      .catch(() => undefined);
    await this.prisma.canvasSnapshot.create({
      data: { boardId: board.id, seq, kind: 'FINAL', storageKey: key },
    });
    await this.prisma.canvasBoard.update({
      where: { id: board.id },
      data: { snapshotKey: key, snapshotSeq: seq },
    });
    this.realtime.toRoom(Rooms.board(board.id), Ev.meetingEnded, { meetingId, reason: 'ended' });
    await this.store.drop(board.id);
  }

  async removeFromBoard(meetingId: string, userId: string) {
    const board = await this.prisma.canvasBoard.findUnique({
      where: { meetingId },
      select: { id: true },
    });
    if (board) await this.realtime.removeUserFrom(userId, Rooms.board(board.id));
  }
}
