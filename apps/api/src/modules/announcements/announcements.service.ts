import { Injectable } from '@nestjs/common';
import {
  AnnouncementFeedQuery,
  AnnouncementItem,
  AnnouncementSummary,
  CreateAnnouncementInput,
  ErrorCode,
  fileKind,
  Page,
  PosterScope,
  ReachEstimate,
  UpdateAnnouncementInput,
} from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgQueryService } from '../org/org-query.service';
import { recipientsSql } from './recipients.sql';
import { buildPosterTree, disallowedTargets, unitFeedLabel, UnitRow } from './targeting';

const POSTS_PER_HOUR = 20;
const SUMMARY_LOOKBACK_DAYS = 365;
const NEEDS_ACTION_MAX = 8;

export const itemInclude = (userId: string) =>
  ({
    targets: { select: { unitId: true } },
    attachments: { include: { media: true } },
    reads: { where: { userId }, select: { readAt: true } },
    acks: { where: { userId }, select: { ackAt: true } },
    author: { select: { role: true, name: true, orgId: true } },
  }) satisfies Prisma.AnnouncementInclude;

export type AnnouncementRow = Prisma.AnnouncementGetPayload<{ include: ReturnType<typeof itemInclude> }>;

export interface UnitIndex {
  list: UnitRow[];
  byId: Map<string, UnitRow>;
}

/**
 * Announcements: scope-checked targeting, a recipient snapshot taken at post time, and a feed
 * that fans out on read (targets ∩ the viewer's units and their ancestors).
 */
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly rate: RateLimitService,
  ) {}

  async units(orgId: string): Promise<UnitIndex> {
    const list = (await this.org.orgUnits(orgId)) as UnitRow[];
    return { list, byId: new Map(list.map((u) => [u.id, u])) };
  }

  // ── poster scope ──

  async posterScope(user: AuthUser): Promise<PosterScope> {
    if (user.role === 'STUDENT') throw AppError.forbidden('Only staff can post announcements.');
    const { list } = await this.units(user.orgId);
    const [taught, headed, counts, me] = await Promise.all([
      this.org.taughtSectionIds(user.id),
      user.role === 'HEAD' ? this.org.headedCourseIds(user.id) : Promise.resolve([]),
      this.prisma.$queryRaw<{ unit_id: string; n: number }[]>`
        SELECT um.unit_id, count(*)::int AS n FROM unit_members um JOIN users u ON u.id = um.user_id
        JOIN org_units o ON o.id = um.unit_id
        WHERE um.member_role = 'STUDENT' AND u.status = 'ACTIVE' AND o.org_id = ${user.orgId}::uuid AND o.type = 'SECTION'
        GROUP BY um.unit_id`,
      this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } }),
    ]);
    const nodes = buildPosterTree(list, {
      role: user.role as 'FACULTY' | 'HEAD' | 'ADMIN',
      taughtSectionIds: new Set(taught),
      headedCourseIds: new Set(headed),
      sectionStudents: new Map(counts.map((c) => [c.unit_id, c.n])),
    });
    return { nodes, canSetSender: user.role !== 'FACULTY', defaultSender: me.name };
  }

  private async assertTargets(user: AuthUser, targetIds: string[]) {
    const scope = await this.posterScope(user);
    const bad = disallowedTargets(targetIds, scope.nodes);
    if (bad.length) throw AppError.forbidden('You can post only to groups in your scope.', ErrorCode.TARGET_NOT_ALLOWED, { unitIds: bad });
    return scope;
  }

  async reach(user: AuthUser, targetIds: string[]): Promise<ReachEstimate> {
    await this.assertTargets(user, targetIds);
    const [r] = await this.prisma.$queryRaw<{ recipients: number; students: number }[]>`
      SELECT count(*)::int AS recipients, count(*) FILTER (WHERE r.is_student)::int AS students
      FROM (${recipientsSql(targetIds, user.orgId, user.id)}) r`;
    return { recipients: r?.recipients ?? 0, students: r?.students ?? 0 };
  }

  // ── create / edit ──

  async create(user: AuthUser, input: CreateAnnouncementInput): Promise<{ id: string; recipientCount: number }> {
    await this.rate.enforce(`ann:post:${user.id}`, POSTS_PER_HOUR, 3600, 'You have posted a lot in the last hour. Try again later.');
    const scope = await this.assertTargets(user, input.targetUnitIds);
    if (input.senderLabel && !scope.canSetSender && input.senderLabel !== scope.defaultSender)
      throw AppError.forbidden('Only heads and admins can post under an office name.');
    const targetIds = [...new Set(input.targetUnitIds)];
    const attachmentIds = [...new Set(input.attachmentIds)];
    if (attachmentIds.length) {
      const ok = await this.prisma.media.count({ where: { id: { in: attachmentIds }, ownerId: user.id, purpose: 'ANNOUNCEMENT', status: 'READY' } });
      if (ok !== attachmentIds.length) throw AppError.unprocessable(ErrorCode.MEDIA_NOT_READY, 'An attachment is missing, still uploading or was rejected.');
    }
    const sender = input.senderLabel ?? scope.defaultSender;

    const { id, recipientCount } = await this.prisma.$transaction(async (tx) => {
      const a = await tx.announcement.create({
        data: {
          authorId: user.id,
          senderLabel: sender,
          title: input.title,
          body: input.body,
          priority: input.priority,
          requiresAck: input.requiresAck,
          dueAt: input.dueAt ?? null,
          expiresAt: input.expiresAt ?? null,
          targets: { createMany: { data: targetIds.map((unitId) => ({ unitId })) } },
          attachments: attachmentIds.length ? { createMany: { data: attachmentIds.map((mediaId) => ({ mediaId })) } } : undefined,
        },
      });
      const n = await tx.$executeRaw`
        INSERT INTO announcement_recipients (announcement_id, user_id, section_id)
        SELECT ${a.id}::uuid, r.user_id, r.section_id FROM (${recipientsSql(targetIds, user.orgId, user.id)}) r`;
      await tx.announcement.update({ where: { id: a.id }, data: { recipientCount: n } });
      await this.audit.log(
        {
          actorId: user.id,
          action: 'announcement.create',
          entityType: 'announcement',
          entityId: a.id,
          summary: `“${input.title}” to ${n} recipient${n === 1 ? '' : 's'}`,
          after: { targetIds, sender, priority: input.priority, requiresAck: input.requiresAck, attachments: attachmentIds.length },
        },
        tx,
      );
      return { id: a.id, recipientCount: n };
    });

    const recipients = await this.prisma.announcementRecipient.findMany({ where: { announcementId: id }, select: { userId: true } });
    const important = input.priority === 'IMPORTANT';
    await this.notifications.notify({
      userIds: recipients.map((r) => r.userId),
      category: 'ANNOUNCEMENT',
      kind: 'announcement',
      title: important ? `Important notice from ${sender}` : `New notice from ${sender}`,
      body: input.title,
      link: `/announcements/${id}`,
      badge: input.requiresAck ? { label: 'acknowledge', tone: 'ink' } : undefined,
      pref: 'announcements',
      urgent: important,
      tag: `ann-${id}`,
    });
    return { id, recipientCount };
  }

  /** Author (or an admin of the same org) only. */
  async loadManageable(user: AuthUser, id: string) {
    const a = await this.prisma.announcement.findUnique({ where: { id }, include: { author: { select: { orgId: true } } } });
    if (!a || a.author.orgId !== user.orgId) throw AppError.notFound('Announcement not found.');
    if (a.authorId !== user.id && user.role !== 'ADMIN') throw AppError.notFound('Announcement not found.');
    return a;
  }

  async update(user: AuthUser, id: string, input: UpdateAnnouncementInput) {
    const a = await this.loadManageable(user, id);
    const data: Prisma.AnnouncementUpdateInput = { editedAt: new Date() };
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const k of ['title', 'body', 'priority', 'dueAt', 'expiresAt'] as const) {
      if (input[k] === undefined) continue;
      before[k] = a[k];
      after[k] = input[k];
      (data as Record<string, unknown>)[k] = input[k];
    }
    // `null` means "clear it", `undefined` means "leave it": compare what will be stored after the
    // edit (the old check treated a cleared expiry as the old one, and ignored expiry-only edits).
    const nextDue = input.dueAt === undefined ? a.dueAt : input.dueAt;
    const nextExpires = input.expiresAt === undefined ? a.expiresAt : input.expiresAt;
    if (nextDue && nextExpires && new Date(nextDue) > new Date(nextExpires))
      throw AppError.badRequest(ErrorCode.VALIDATION, 'The due date must be before “show until”.');
    await this.prisma.$transaction(async (tx) => {
      await tx.announcement.update({ where: { id }, data });
      await this.audit.log({ actorId: user.id, action: 'announcement.edit', entityType: 'announcement', entityId: id, summary: `“${a.title}” edited`, before, after }, tx);
    });
    return this.get(user, id);
  }

  // ── visibility ──

  /** Feed rule: a target is one of my units or an ancestor of one. */
  async visibleWhere(user: AuthUser): Promise<Prisma.AnnouncementWhereInput> {
    const unitIds = await this.org.userUnitIdsWithAncestors(user.id);
    return { targets: { some: { unitId: { in: unitIds } } }, author: { orgId: user.orgId } };
  }

  /** Author, same-org admin, a snapshot recipient, or someone the feed rule includes. */
  async canView(user: AuthUser, id: string): Promise<boolean> {
    const visible = await this.visibleWhere(user);
    const n = await this.prisma.announcement.count({
      where: {
        id,
        author: { orgId: user.orgId },
        OR: [{ authorId: user.id }, ...(user.role === 'ADMIN' ? [{}] : []), { recipients: { some: { userId: user.id } } }, visible],
      },
    });
    return n > 0;
  }

  toItem(a: AnnouncementRow, user: AuthUser, units: UnitIndex, myUnits: Set<string>, now = new Date()): AnnouncementItem {
    const mine = a.targets.filter((t) => myUnits.has(t.unitId));
    const shown = (mine.length ? mine : a.targets).map((t) => units.byId.get(t.unitId)).filter((u): u is UnitRow => !!u);
    return {
      id: a.id,
      title: a.title,
      body: a.body,
      priority: a.priority,
      requiresAck: a.requiresAck,
      dueAt: a.dueAt?.toISOString() ?? null,
      expiresAt: a.expiresAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
      editedAt: a.editedAt?.toISOString() ?? null,
      sender: a.senderLabel,
      audience: shown.map((u) => unitFeedLabel(u, units.byId)),
      attachments: a.attachments
        .filter((x) => x.media.status === 'READY')
        .map((x) => ({ id: x.media.id, fileName: x.media.fileName, mimeType: x.media.mimeType, sizeBytes: x.media.sizeBytes, kind: fileKind(x.media.fileName) })),
      expired: !!a.expiresAt && a.expiresAt <= now,
      me: { seenAt: a.reads[0]?.readAt.toISOString() ?? null, ackAt: a.acks[0]?.ackAt.toISOString() ?? null },
      canManage: a.authorId === user.id || user.role === 'ADMIN',
    };
  }

  // ── feed ──

  async feed(user: AuthUser, q: AnnouncementFeedQuery): Promise<Page<AnnouncementItem>> {
    const now = new Date();
    const live: Prisma.AnnouncementWhereInput = { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
    const byFilter: Record<AnnouncementFeedQuery['filter'], Prisma.AnnouncementWhereInput> = {
      all: live,
      important: { AND: [live, { priority: 'IMPORTANT' }] },
      ack: { AND: [live, { requiresAck: true, acks: { none: { userId: user.id } } }] },
      expired: { expiresAt: { lte: now } },
    };
    const search: Prisma.AnnouncementWhereInput = q.q
      ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { body: { contains: q.q, mode: 'insensitive' } }] }
      : {};
    const [visible, units, myUnits] = await Promise.all([this.visibleWhere(user), this.units(user.orgId), this.org.userUnitIdsWithAncestors(user.id)]);
    const rows = await this.prisma.announcement.findMany({
      where: { AND: [visible, byFilter[q.filter], search] },
      include: itemInclude(user.id),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const mySet = new Set(myUnits);
    const items = rows.slice(0, q.limit).map((a) => this.toItem(a, user, units, mySet, now));
    return { items, nextCursor: rows.length > q.limit ? items[items.length - 1]!.id : null };
  }

  async get(user: AuthUser, id: string): Promise<AnnouncementItem> {
    if (!(await this.canView(user, id))) throw AppError.notFound('Announcement not found.');
    const [a, units, myUnits] = await Promise.all([
      this.prisma.announcement.findUniqueOrThrow({ where: { id }, include: itemInclude(user.id) }),
      this.units(user.orgId),
      this.org.userUnitIdsWithAncestors(user.id),
    ]);
    return this.toItem(a, user, units, new Set(myUnits));
  }

  async summary(user: AuthUser): Promise<AnnouncementSummary> {
    const now = new Date();
    const visible = await this.visibleWhere(user);
    const live: Prisma.AnnouncementWhereInput = { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
    const [path, actions, recent] = await Promise.all([
      this.audiencePath(user),
      this.prisma.announcement.findMany({
        where: { AND: [visible, live, { OR: [{ requiresAck: true, acks: { none: { userId: user.id } } }, { dueAt: { gt: now } }] }] },
        select: { id: true, title: true, requiresAck: true, dueAt: true, acks: { where: { userId: user.id }, select: { ackAt: true } } },
        orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
        take: NEEDS_ACTION_MAX,
      }),
      this.prisma.announcement.findMany({
        where: { AND: [visible, { createdAt: { gte: new Date(now.getTime() - SUMMARY_LOOKBACK_DAYS * 86_400_000) } }] },
        select: { senderLabel: true, author: { select: { role: true } } },
      }),
    ]);
    const counts = new Map<string, number>();
    // Individual teachers are grouped so the list stays short; offices keep their own name.
    for (const r of recent) {
      const key = r.author.role === 'FACULTY' ? 'Section teachers' : r.senderLabel;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return {
      audiencePath: path,
      needsAction: actions.map((a) => ({ id: a.id, title: a.title, kind: a.requiresAck && !a.acks.length ? 'ack' : 'due', dueAt: a.dueAt?.toISOString() ?? null })),
      bySender: [...counts.entries()].map(([sender, count]) => ({ sender, count })).sort((a, b) => b.count - a.count || a.sender.localeCompare(b.sender)),
    };
  }

  private async audiencePath(user: AuthUser): Promise<string[]> {
    // A student's section, else a head's course; teachers (many sections) just see the university.
    const ms = await this.prisma.unitMember.findMany({
      where: { userId: user.id, memberRole: { in: ['STUDENT', 'HEAD'] }, unit: { archivedAt: null } },
      select: { unitId: true, memberRole: true },
    });
    const m = ms.find((x) => x.memberRole === 'STUDENT') ?? ms.find((x) => x.memberRole === 'HEAD');
    if (m) return (await this.org.ancestors(m.unitId)).reverse().map((u) => (u.type === 'SECTION' ? u.name : u.shortName));
    const root = await this.prisma.orgUnit.findFirst({ where: { orgId: user.orgId, type: 'UNIVERSITY' }, select: { shortName: true } });
    return root ? [root.shortName] : [];
  }

  // ── read / acknowledge ──

  /** Marks visible notices as seen (batched from the feed as cards scroll into view). Idempotent. */
  async markRead(user: AuthUser, ids: string[]) {
    const visible = await this.visibleWhere(user);
    const ok = await this.prisma.announcement.findMany({
      where: { id: { in: ids }, OR: [visible, { recipients: { some: { userId: user.id } } }] },
      select: { id: true },
    });
    if (ok.length) await this.prisma.announcementRead.createMany({ data: ok.map((a) => ({ announcementId: a.id, userId: user.id })), skipDuplicates: true });
    return { marked: ok.length };
  }

  /** "I have read this": irreversible, idempotent; returns the server time of the first ack. */
  async acknowledge(user: AuthUser, id: string): Promise<{ ackAt: string }> {
    if (!(await this.canView(user, id))) throw AppError.notFound('Announcement not found.');
    const a = await this.prisma.announcement.findUniqueOrThrow({ where: { id }, select: { requiresAck: true, authorId: true } });
    if (!a.requiresAck) throw AppError.badRequest(ErrorCode.ACK_NOT_REQUIRED, 'This notice does not need an acknowledgement.');
    if (a.authorId === user.id) throw AppError.badRequest(ErrorCode.ACK_NOT_REQUIRED, 'You posted this notice.');
    await this.prisma.$transaction([
      this.prisma.announcementRead.createMany({ data: [{ announcementId: id, userId: user.id }], skipDuplicates: true }),
      this.prisma.announcementAck.createMany({ data: [{ announcementId: id, userId: user.id }], skipDuplicates: true }),
    ]);
    const ack = await this.prisma.announcementAck.findUniqueOrThrow({ where: { announcementId_userId: { announcementId: id, userId: user.id } } });
    return { ackAt: ack.ackAt.toISOString() };
  }

  /** Nav count: live notices I have not opened, plus must-acknowledge ones I have not acknowledged. */
  /** Student home: unacknowledged must-acknowledge notices (count + the newest title). */
  async mustAck(user: AuthUser): Promise<{ count: number; firstTitle: string | null }> {
    const now = new Date();
    const where = {
      AND: [
        await this.visibleWhere(user),
        { authorId: { not: user.id } },
        { requiresAck: true, acks: { none: { userId: user.id } } },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      ],
    };
    const [count, first] = await Promise.all([
      this.prisma.announcement.count({ where }),
      this.prisma.announcement.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { title: true } }),
    ]);
    return { count, firstTitle: first?.title ?? null };
  }

  async toActCount(user: AuthUser): Promise<number> {
    const now = new Date();
    const visible = await this.visibleWhere(user);
    return this.prisma.announcement.count({
      where: {
        AND: [
          visible,
          { authorId: { not: user.id } },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          { OR: [{ reads: { none: { userId: user.id } } }, { requiresAck: true, acks: { none: { userId: user.id } } }] },
        ],
      },
    });
  }
}
