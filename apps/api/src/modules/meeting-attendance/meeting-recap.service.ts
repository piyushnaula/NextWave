import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ErrorCode, MeetingRecap } from '@nextwave/shared';
import { Queue } from 'bullmq';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { AppConfig } from '../../config/config.module';
import { PrismaService } from '../../database/prisma.service';
import { Q } from '../../queue/queues';
import { MessagesService } from '../chat/messages.service';
import { MeetingsService } from '../meetings/meetings.service';
import { OrgQueryService } from '../org/org-query.service';
import { SettingsService } from '../users/settings.service';
import { buildReplay, highlightsFrom, ReplayElement } from './recap.logic';

/** Give the canvas a moment to write its final flush before the pack reads the board. */
const POST_DELAY_MS = 10_000;
const PACK_ACTION = 'meeting.pack.post';

type Meeting = Awaited<ReturnType<MeetingsService['loadMeeting']>>;

/**
 * After-class pack: canvas replay, downloads (rendered in the browser from the final board),
 * the post to the section chat and — for teachers — "Class at a glance". No video is recorded.
 */
@Injectable()
export class MeetingRecapService {
  private readonly logger = new Logger(MeetingRecapService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly meetings: MeetingsService,
    private readonly org: OrgQueryService,
    private readonly messages: MessagesService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
    @InjectQueue(Q.maintenance) private readonly queue: Queue,
  ) {}

  /** Teachers see everything; students who could join see the board and the post (never attendance). */
  private async isTeacher(user: AuthUser, m: Meeting): Promise<boolean> {
    if (m.host.orgId !== user.orgId) throw AppError.notFound('Meeting not found.');
    if (m.hostId === user.id || user.role === 'ADMIN') return true;
    if (
      user.role === 'HEAD' &&
      m.unitId &&
      (await this.org.isHeadOfSection(user.id, user.role, m.unitId))
    )
      return true;
    // Same audience as the class itself (removed people are refused).
    await this.meetings.decide(user, { ...m, status: 'LIVE' });
    return false;
  }

  async recap(user: AuthUser, meetingId: string): Promise<MeetingRecap> {
    const m = await this.meetings.loadMeeting(meetingId);
    const isTeacher = await this.isTeacher(user, m);
    if (m.status !== 'ENDED')
      throw AppError.conflict(
        ErrorCode.CONFLICT,
        'The after-class pack is ready when the class ends.',
      );

    const board = await this.prisma.canvasBoard.findUnique({
      where: { meetingId },
      select: { id: true },
    });
    const [elementRows, changeRows] = board
      ? await Promise.all([
          this.prisma.canvasElement.findMany({
            where: { boardId: board.id },
            select: { elementId: true, ownerId: true, data: true },
          }),
          this.prisma.canvasChange.findMany({
            where: {
              boardId: board.id,
              action: { in: ['CREATE', 'DELETE', 'RESTORE', 'CLEAR', 'UNDO_CLEAR'] },
            },
            orderBy: { seq: 'asc' },
            select: { seq: true, action: true, actorId: true, elementId: true, data: true },
          }),
        ])
      : [[], []];
    const byId = new Map(
      elementRows.map((e) => [
        e.elementId,
        e.data as unknown as Record<string, unknown> & ReplayElement,
      ]),
    );
    const names = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: [...new Set(changeRows.map((c) => c.actorId))] } },
          select: { id: true, name: true },
        })
      ).map((u) => [u.id, u.name]),
    );
    const replay = buildReplay(
      changeRows.map((c) => ({ ...c, data: (c.data ?? null) as Record<string, unknown> | null })),
      byId,
      (id) => names.get(id) ?? 'Someone',
      user.id,
    );
    // The client decides visibility per step; every element is sent in its last saved shape.
    const elements = replay.usedIds.map((id) => ({ ...byId.get(id)!, isDeleted: false }));

    const conv =
      m.access === 'SECTION' && m.unitId
        ? await this.prisma.conversation.findFirst({
            where: { type: 'SECTION', unitId: m.unitId },
            select: { title: true },
          })
        : null;
    const posted = await this.prisma.auditLog.count({
      where: { action: PACK_ACTION, entityType: 'meeting', entityId: meetingId },
    });
    const autoPost =
      isTeacher && m.hostId === user.id
        ? (await this.settings.get(user.id)).facultyDefaults.postRecapToChat
        : m.postPackToChat;

    return {
      meeting: {
        id: m.id,
        title: m.title,
        startedAt: m.startedAt?.toISOString() ?? null,
        endedAt: m.endedAt?.toISOString() ?? null,
        accessLabel: m.unitId ? await this.org.unitLabel(m.unitId) : '',
      },
      isTeacher,
      replay: { elements, steps: replay.steps, truncated: replay.truncated },
      pack: {
        posted: posted > 0,
        conversationTitle: conv?.title ?? null,
        title: `${m.title} — class notes`,
        highlights: this.highlights(elementRows, m.hostId),
        autoPost,
      },
      glance: isTeacher ? await this.glance(m, board?.id ?? null, elementRows) : null,
    };
  }

  private highlights(rows: { ownerId: string; data: unknown }[], hostId: string) {
    return highlightsFrom(
      rows
        .map((r) => ({
          el: r.data as { type?: string; text?: unknown; isDeleted?: boolean },
          byHost: r.ownerId === hostId,
        }))
        .filter((r) => r.el.type === 'text' && !r.el.isDeleted && typeof r.el.text === 'string')
        .map((r) => ({ text: r.el.text as string, byHost: r.byHost })),
    );
  }

  private async glance(m: Meeting, boardId: string | null, elementRows: { ownerId: string }[]) {
    const session = await this.prisma.attendanceSession.findUnique({
      where: { meetingId: m.id },
      select: { id: true },
    });
    const [present, roster, check, undone, chat] = await Promise.all([
      session
        ? this.prisma.attendanceRecord.count({
            where: { sessionId: session.id, isGuest: false, status: 'PRESENT' },
          })
        : 0,
      session
        ? this.prisma.attendanceRecord.count({ where: { sessionId: session.id, isGuest: false } })
        : 0,
      this.prisma.presenceCheck.findFirst({
        where: { meetingId: m.id, decidedAt: { not: null } },
        orderBy: { runNo: 'desc' },
        select: { id: true },
      }),
      boardId ? this.prisma.canvasChange.count({ where: { boardId, action: 'REJECTED' } }) : 0,
      this.prisma.message.count({
        where: { conversation: { meetingId: m.id }, type: { not: 'SYSTEM' }, deletedAt: null },
      }),
    ]);
    return {
      present,
      roster,
      answered: check
        ? await this.prisma.presenceResponse.count({ where: { checkId: check.id } })
        : 0,
      drawers: new Set(elementRows.map((e) => e.ownerId)).size,
      undone,
      chatMessages: chat,
      sessionId: session?.id ?? null,
    };
  }

  // ── post to the section chat ──

  /** Meeting ended: queue the pack post (section classes whose host asked for it). */
  async schedulePost(meetingId: string) {
    const m = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { postPackToChat: true, access: true, unitId: true },
    });
    if (!m?.postPackToChat || m.access !== 'SECTION' || !m.unitId) return;
    await this.queue.add(
      'recap-post',
      { meetingId },
      { jobId: `recap-${meetingId}`, delay: POST_DELAY_MS },
    );
  }

  /** Worker job. Idempotent: one post per meeting (the audit row is the marker). */
  async postPack(meetingId: string): Promise<{ posted: boolean }> {
    const m = await this.meetings.loadMeeting(meetingId);
    if (m.status !== 'ENDED' || !m.unitId) return { posted: false };
    const conv = await this.prisma.conversation.findFirst({
      where: { type: 'SECTION', unitId: m.unitId },
      select: { id: true },
    });
    if (!conv) return { posted: false };
    const board = await this.prisma.canvasBoard.findUnique({
      where: { meetingId },
      select: { id: true },
    });
    const rows = board
      ? await this.prisma.canvasElement.findMany({
          where: { boardId: board.id },
          select: { ownerId: true, data: true },
        })
      : [];
    const highlights = this.highlights(rows, m.hostId);
    const link = `${this.config.env.WEB_ORIGIN.replace(/\/+$/, '')}/meetings/${meetingId}/recap`;
    const text = `${m.title} — class notes. Board replay and downloads: ${link}${highlights ? ` · Highlights: ${highlights}` : ''}`;

    const id = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pack:${meetingId}`}))`;
      if (
        await tx.auditLog.count({
          where: { action: PACK_ACTION, entityType: 'meeting', entityId: meetingId },
        })
      )
        return null;
      const msgId = await this.messages.postSystem(tx, conv.id, text);
      await this.audit.log(
        {
          actorId: m.hostId,
          action: PACK_ACTION,
          entityType: 'meeting',
          entityId: meetingId,
          summary: `After-class pack posted to the section chat`,
        },
        tx,
      );
      return msgId;
    });
    if (id) await this.messages.broadcast([id]);
    else this.logger.debug(`pack for ${meetingId} was already posted`);
    return { posted: !!id };
  }
}
