import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Ev, NOTIFICATION_FILTERS, NotificationBadge, NotificationCategory, NotificationFilter, NotificationItem, NotifyKey, Page } from '@nextwave/shared';
import { Notification, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { AppError } from '../../common/errors/app-error';
import { PrismaService, Tx } from '../../database/prisma.service';
import { Q } from '../../queue/queues';
import { RealtimeService } from '../../realtime/realtime.service';

export interface NotifyInput {
  userIds: string[];
  category: NotificationCategory;
  title: string;
  body: string;
  link?: string;
  /** Finer type for the inbox icon (attendance_open, announcement, device_linked, …). */
  kind?: string;
  badge?: NotificationBadge;
  /** Urgent, actionable row: rendered with the light-lime background. */
  highlight?: boolean;
  /** The user switch that can silence the push for this alert (inbox row is always kept). */
  pref?: NotifyKey;
  /** Bypass quiet hours (IMPORTANT announcements, attendance open during class). */
  urgent?: boolean;
  /** Collapses repeated pushes on the device (one per announcement, session, …). */
  tag?: string;
  /** Extra keys stored in `data` (e.g. conversationId for collapsed chat rows). */
  extra?: Record<string, string | number | boolean>;
}

/** The job the worker's push processor consumes. */
export interface PushJob {
  userIds: string[];
  title: string;
  body: string;
  link: string | null;
  tag: string | null;
  pref: NotifyKey | null;
  urgent: boolean;
  /** Set on the re-queued copy after quiet hours: never defer twice. */
  deferred?: boolean;
}

interface StoredData {
  kind?: string;
  badge?: NotificationBadge;
  highlight?: boolean;
}

/**
 * In-app inbox + realtime + push fan-out. The inbox row is the source of truth; push is a
 * best-effort job (worker) that respects each user's preferences and quiet hours.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    @InjectQueue(Q.notify) private readonly notifyQueue: Queue,
  ) {}

  async notify(input: NotifyInput, tx?: Tx) {
    const ids = [...new Set(input.userIds)];
    if (!ids.length) return;
    const db = tx ?? this.prisma;
    const now = new Date();
    const data: StoredData & Record<string, unknown> = { ...input.extra, kind: input.kind, badge: input.badge, highlight: input.highlight };
    await db.notification.createMany({
      data: ids.map((userId) => ({
        userId,
        category: input.category,
        title: input.title,
        body: input.body,
        link: input.link ?? null,
        data: data as Prisma.InputJsonValue,
        createdAt: now,
      })),
    });
    const payload = { category: input.category, kind: input.kind ?? input.category.toLowerCase(), title: input.title, body: input.body, link: input.link ?? null, createdAt: now.toISOString() };
    const job: PushJob = {
      userIds: ids,
      title: input.title,
      body: input.body,
      link: input.link ?? null,
      tag: input.tag ?? null,
      pref: input.pref ?? null,
      urgent: !!input.urgent,
    };
    const deliver = async () => {
      this.realtime.toUser(ids, Ev.notificationNew, payload);
      await this.notifyQueue.add('push', job, { removeOnComplete: true, removeOnFail: 100, attempts: 3, backoff: { type: 'exponential', delay: 2000 } });
    };
    // When called inside a transaction, deliver after the caller commits (best effort if it rolls back).
    if (tx) setImmediate(() => void deliver().catch(() => undefined));
    else await deliver();
  }

  // ── inbox (always scoped to the signed-in user) ──

  async list(userId: string, q: { category?: NotificationFilter; cursor?: string; limit: number }): Promise<Page<NotificationItem>> {
    const where: Prisma.NotificationWhereInput = { userId, ...(q.category ? { category: { in: [...NOTIFICATION_FILTERS[q.category]] } } : {}) };
    const rows = await this.prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const items = rows.slice(0, q.limit).map(toItem);
    return { items, nextCursor: rows.length > q.limit ? items[items.length - 1]!.id : null };
  }

  async markRead(userId: string, id: string) {
    const n = await this.prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
    if (n.count === 0 && !(await this.prisma.notification.count({ where: { id, userId } }))) throw AppError.notFound('Notification not found.');
    return { ok: true };
  }

  async markAllRead(userId: string, category?: NotificationFilter) {
    const n = await this.prisma.notification.updateMany({
      where: { userId, readAt: null, ...(category ? { category: { in: [...NOTIFICATION_FILTERS[category]] } } : {}) },
      data: { readAt: new Date() },
    });
    return { updated: n.count };
  }
}

function toItem(n: Notification): NotificationItem {
  const d = (n.data ?? {}) as StoredData;
  return {
    id: n.id,
    category: n.category,
    kind: d.kind ?? n.category.toLowerCase(),
    title: n.title,
    body: n.body,
    link: n.link,
    badge: d.badge ?? null,
    highlight: !!d.highlight,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}
