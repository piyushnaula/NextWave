import { Injectable } from '@nestjs/common';
import { ANNOUNCEMENT_LIMITS, AnnouncementStats, ErrorCode, MyAnnouncementRow, Page } from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import Papa from 'papaparse';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { safeCell } from '../attendance/erp-csv';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgQueryService } from '../org/org-query.service';
import { AnnouncementsService, itemInclude } from './announcements.service';
import { sentToLabel, unitShortLabel, UnitRow } from './targeting';

const TIMELINE_POINTS = 12;
const PENDING_PREVIEW = 50;
const COOLDOWN_MS = ANNOUNCEMENT_LIMITS.remindCooldownH * 3600_000;

interface PendingRow {
  user_id: string;
  name: string;
  email: string;
  enrollment_id: string | null;
  section_id: string | null;
  read_at: Date | null;
}

/**
 * Poster-side numbers. Every count is over the recipient snapshot taken at post time, so a
 * student who joins the section later can read the notice but never moves "seen 112 of 125".
 */
@Injectable()
export class AnnouncementStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly announcements: AnnouncementsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly org: OrgQueryService,
  ) {}

  async mine(user: AuthUser, q: { cursor?: string; limit: number }): Promise<Page<MyAnnouncementRow>> {
    const rows = await this.prisma.announcement.findMany({
      where: { authorId: user.id },
      include: { targets: { select: { unitId: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, q.limit);
    const ids = page.map((r) => r.id);
    const counts = ids.length
      ? await this.prisma.$queryRaw<{ id: string; seen: number; acked: number }[]>`
          SELECT r.announcement_id AS id, count(rd.user_id)::int AS seen, count(ak.user_id)::int AS acked
          FROM announcement_recipients r
          LEFT JOIN announcement_reads rd ON rd.announcement_id = r.announcement_id AND rd.user_id = r.user_id
          LEFT JOIN announcement_acks ak ON ak.announcement_id = r.announcement_id AND ak.user_id = r.user_id
          WHERE r.announcement_id = ANY(${ids}::uuid[])
          GROUP BY r.announcement_id`
      : [];
    const byId = new Map(counts.map((c) => [c.id, c]));
    const units = await this.announcements.units(user.orgId);
    const now = new Date();
    const items = page.map((a) => ({
      id: a.id,
      title: a.title,
      sentTo: sentToLabel(a.targets.map((t) => units.byId.get(t.unitId)).filter((u): u is UnitRow => !!u), units.byId),
      delivered: a.recipientCount,
      seen: byId.get(a.id)?.seen ?? 0,
      acked: a.requiresAck ? (byId.get(a.id)?.acked ?? 0) : null,
      status: (a.expiresAt && a.expiresAt <= now ? 'expired' : 'live') as MyAnnouncementRow['status'],
      createdAt: a.createdAt.toISOString(),
    }));
    return { items, nextCursor: rows.length > q.limit ? items[items.length - 1]!.id : null };
  }

  /** "Still to act": not acknowledged when ack is required, otherwise not opened. */
  private pendingCondition(requiresAck: boolean) {
    return requiresAck ? Prisma.sql`ak.user_id IS NULL` : Prisma.sql`rd.user_id IS NULL`;
  }

  private pendingRows(id: string, requiresAck: boolean, limit?: number) {
    return this.prisma.$queryRaw<PendingRow[]>`
      SELECT u.id AS user_id, u.name, u.email, u.enrollment_id, r.section_id, rd.read_at
      FROM announcement_recipients r
      JOIN users u ON u.id = r.user_id
      LEFT JOIN announcement_reads rd ON rd.announcement_id = r.announcement_id AND rd.user_id = r.user_id
      LEFT JOIN announcement_acks ak ON ak.announcement_id = r.announcement_id AND ak.user_id = r.user_id
      WHERE r.announcement_id = ${id}::uuid AND ${this.pendingCondition(requiresAck)}
      ORDER BY (rd.user_id IS NOT NULL), u.name, u.id
      ${limit ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}`;
  }

  async stats(user: AuthUser, id: string, now = new Date()): Promise<AnnouncementStats> {
    const base = await this.announcements.loadManageable(user, id);
    const [a, units, myUnits] = await Promise.all([
      this.prisma.announcement.findUniqueOrThrow({ where: { id }, include: itemInclude(user.id) }),
      this.announcements.units(user.orgId),
      this.org.userUnitIdsWithAncestors(user.id),
    ]);
    const [sections, times, pending, [pendingTotal]] = await Promise.all([
      this.prisma.$queryRaw<{ section_id: string | null; total: number; seen: number; acked: number }[]>`
        SELECT r.section_id, count(*)::int AS total, count(rd.user_id)::int AS seen, count(ak.user_id)::int AS acked
        FROM announcement_recipients r
        LEFT JOIN announcement_reads rd ON rd.announcement_id = r.announcement_id AND rd.user_id = r.user_id
        LEFT JOIN announcement_acks ak ON ak.announcement_id = r.announcement_id AND ak.user_id = r.user_id
        WHERE r.announcement_id = ${id}::uuid
        GROUP BY r.section_id`,
      this.prisma.$queryRaw<{ read_at: Date | null; ack_at: Date | null }[]>`
        SELECT rd.read_at, ak.ack_at FROM announcement_recipients r
        LEFT JOIN announcement_reads rd ON rd.announcement_id = r.announcement_id AND rd.user_id = r.user_id
        LEFT JOIN announcement_acks ak ON ak.announcement_id = r.announcement_id AND ak.user_id = r.user_id
        WHERE r.announcement_id = ${id}::uuid AND rd.user_id IS NOT NULL`,
      this.pendingRows(id, a.requiresAck, PENDING_PREVIEW),
      this.prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM announcement_recipients r
        LEFT JOIN announcement_reads rd ON rd.announcement_id = r.announcement_id AND rd.user_id = r.user_id
        LEFT JOIN announcement_acks ak ON ak.announcement_id = r.announcement_id AND ak.user_id = r.user_id
        WHERE r.announcement_id = ${id}::uuid AND ${this.pendingCondition(a.requiresAck)}`,
    ]);

    const label = (sectionId: string | null) => {
      const u = sectionId ? units.byId.get(sectionId) : undefined;
      return u ? unitShortLabel(u, units.byId) : 'Staff';
    };
    const delivered = sections.reduce((n, s) => n + s.total, 0);
    const seen = sections.reduce((n, s) => n + s.seen, 0);
    const acked = sections.reduce((n, s) => n + s.acked, 0);
    const notOpened = delivered - seen;

    // Cumulative curve from post time to now (or expiry, whichever is first).
    const start = a.createdAt.getTime();
    const end = Math.max(start + 60_000, Math.min(now.getTime(), a.expiresAt?.getTime() ?? Infinity));
    const readTs = times.map((t) => t.read_at!.getTime()).sort((x, y) => x - y);
    const ackTs = times.filter((t) => t.ack_at).map((t) => t.ack_at!.getTime()).sort((x, y) => x - y);
    const upTo = (arr: number[], t: number) => {
      let lo = 0;
      let hi = arr.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid]! <= t) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const timeline = Array.from({ length: TIMELINE_POINTS + 1 }, (_, i) => {
      const t = start + ((end - start) * i) / TIMELINE_POINTS;
      return { at: new Date(t).toISOString(), seen: upTo(readTs, t), acked: upTo(ackTs, t) };
    });

    const targets = a.targets
      .map((t) => units.byId.get(t.unitId))
      .filter((u): u is UnitRow => !!u)
      .map((u) => ({ id: u.id, label: u.type === 'SECTION' ? `${units.byId.get(u.parentId!)?.shortName ?? ''} · ${u.name}` : unitShortLabel(u, units.byId), short: unitShortLabel(u, units.byId) }));
    const remindAt = base.lastRemindedAt ? new Date(base.lastRemindedAt.getTime() + COOLDOWN_MS) : null;

    return {
      announcement: {
        ...this.announcements.toItem(a, user, units, new Set(myUnits), now),
        targets,
        lastRemindedAt: base.lastRemindedAt?.toISOString() ?? null,
        remindAvailableAt: remindAt && remindAt > now ? remindAt.toISOString() : null,
      },
      delivered,
      seen,
      acked,
      notAcked: a.requiresAck ? delivered - acked : 0,
      notOpened,
      bySection: sections
        .map((s) => ({ label: label(s.section_id), total: s.total, seen: s.seen, acked: s.acked }))
        .sort((x, y) => (x.label === 'Staff' ? 1 : y.label === 'Staff' ? -1 : x.label.localeCompare(y.label, 'en', { numeric: true }))),
      timeline,
      pending: pending.map((p) => ({ userId: p.user_id, name: p.name, section: p.section_id ? label(p.section_id) : null, state: p.read_at ? 'seen' : 'not_opened' })),
      pendingTotal: pendingTotal?.n ?? 0,
    };
  }

  async pendingCsv(user: AuthUser, id: string): Promise<{ filename: string; csv: string }> {
    const a = await this.announcements.loadManageable(user, id);
    const [rows, units] = await Promise.all([this.pendingRows(id, a.requiresAck), this.announcements.units(user.orgId)]);
    const acks = await this.prisma.announcementAck.findMany({ where: { announcementId: id }, select: { userId: true, ackAt: true } });
    const ackBy = new Map(acks.map((x) => [x.userId, x.ackAt]));
    const fields = ['enrollment_id', 'name', 'email', 'section', 'seen_at', 'acked_at'];
    const data = rows.map((r) => {
      const sec = r.section_id ? units.byId.get(r.section_id) : undefined;
      return [r.enrollment_id ?? '', r.name, r.email, sec ? unitShortLabel(sec, units.byId) : '', r.read_at?.toISOString() ?? '', ackBy.get(r.user_id)?.toISOString() ?? ''].map(safeCell);
    });
    const slug = a.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'notice';
    return { filename: `${a.requiresAck ? 'not-acknowledged' : 'not-seen'}_${slug}.csv`, csv: Papa.unparse({ fields, data }) };
  }

  /**
   * Push a reminder to everyone still to act. The cooldown is claimed with one conditional
   * UPDATE, so two clicks (or two tabs) can never send two reminders.
   */
  async remind(user: AuthUser, id: string, now = new Date()): Promise<{ reminded: number; at: string }> {
    const a = await this.announcements.loadManageable(user, id);
    if (a.expiresAt && a.expiresAt <= now) throw AppError.conflict(ErrorCode.CONFLICT, 'This notice has expired.');
    const pending = await this.pendingRows(id, a.requiresAck);
    if (!pending.length) throw AppError.conflict(ErrorCode.CONFLICT, a.requiresAck ? 'Everyone has acknowledged already.' : 'Everyone has seen it already.');

    const claimed = await this.prisma.announcement.updateMany({
      where: { id, OR: [{ lastRemindedAt: null }, { lastRemindedAt: { lte: new Date(now.getTime() - COOLDOWN_MS) } }] },
      data: { lastRemindedAt: now },
    });
    if (claimed.count !== 1) {
      const fresh = await this.prisma.announcement.findUniqueOrThrow({ where: { id }, select: { lastRemindedAt: true } });
      const retryS = fresh.lastRemindedAt ? Math.max(1, Math.ceil((fresh.lastRemindedAt.getTime() + COOLDOWN_MS - now.getTime()) / 1000)) : 60;
      throw AppError.tooMany(`You can remind again in ${Math.ceil(retryS / 3600)} h.`, retryS, ErrorCode.REMIND_COOLDOWN);
    }
    await this.audit.log({ actorId: user.id, action: 'announcement.remind', entityType: 'announcement', entityId: id, summary: `Reminder for “${a.title}” to ${pending.length}` });
    await this.notifications.notify({
      userIds: pending.map((p) => p.user_id),
      category: 'ANNOUNCEMENT',
      kind: 'announcement',
      title: `Reminder from ${a.senderLabel}`,
      body: a.requiresAck ? `Please acknowledge: ${a.title}` : a.title,
      link: `/announcements/${id}`,
      badge: a.requiresAck ? { label: 'acknowledge', tone: 'ink' } : undefined,
      pref: 'announcements',
      urgent: a.priority === 'IMPORTANT',
      tag: `ann-${id}`,
    });
    return { reminded: pending.length, at: now.toISOString() };
  }
}
