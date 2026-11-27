import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { DEFAULT_NOTIFY_PREFS, isAllowedPushEndpoint, NotifyPrefs } from '@nextwave/shared';
import { Job, Queue } from 'bullmq';
import webpush, { WebPushError } from 'web-push';
import { AppConfig } from '../../config/config.module';
import { PrismaService } from '../../database/prisma.service';
import { FeatureFlagsService } from '../../policy/feature-flags.service';
import { PolicyService } from '../../policy/policy.service';
import { JobStatsService } from '../../queue/job-stats.service';
import { Q } from '../../queue/queues';
import type { PushJob } from './notifications.service';
import { policyQuietHours, QuietHours, quietDelayMs } from './quiet-hours';

const SEND_CONCURRENCY = 50;
const PUSH_TTL_S = 6 * 3600;
const PUSH_TIMEOUT_MS = 5000;
/** Land just after the quiet window ends so the re-check never lands inside it. */
const DEFER_SLACK_MS = 1000;

/**
 * Worker-only Web Push delivery. Per recipient: skip if the matching preference is off,
 * hold until quiet hours end unless the alert is urgent, then send to every subscribed
 * browser. Dead subscriptions (404/410) are deleted. Failures to one browser never fail the
 * job, otherwise a BullMQ retry would push again to everyone who already got it.
 */
@Processor(Q.notify, { concurrency: 5 })
export class PushProcessor extends WorkerHost {
  private readonly logger = new Logger(PushProcessor.name);
  private readonly enabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly policy: PolicyService,
    config: AppConfig,
    @InjectQueue(Q.notify) private readonly queue: Queue,
    private readonly stats: JobStatsService,
  ) {
    super();
    const e = config.env;
    this.enabled = !!(e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY);
    if (this.enabled) webpush.setVapidDetails(e.VAPID_SUBJECT, e.VAPID_PUBLIC_KEY, e.VAPID_PRIVATE_KEY);
    else this.logger.warn('VAPID keys not set: web push disabled (in-app notifications still work)');
  }

  async process(job: Job<PushJob>) {
    if (job.name !== 'push' || !this.enabled) return { sent: 0 };
    if (!(await this.flags.isOn('push'))) return { sent: 0, reason: 'flag_off' };
    const data = job.data;

    // Only users with at least one subscribed browser matter; most recipients may have none.
    const all = await this.prisma.pushSubscription.findMany({
      where: { userId: { in: data.userIds } },
      select: { id: true, userId: true, endpoint: true, p256dh: true, auth: true },
    });
    // Never POST to a host that is not a known push service (SSRF guard; also checked on subscribe).
    const rejected = all.filter((s) => !isAllowedPushEndpoint(s.endpoint)).map((s) => s.id);
    if (rejected.length) await this.prisma.pushSubscription.deleteMany({ where: { id: { in: rejected } } });
    const subs = all.filter((s) => isAllowedPushEndpoint(s.endpoint));
    if (!subs.length) return { sent: 0 };
    const userIds = [...new Set(subs.map((s) => s.userId))];
    const settings = await this.prisma.userSettings.findMany({ where: { userId: { in: userIds } } });
    const byUser = new Map(settings.map((s) => [s.userId, s]));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds }, status: 'ACTIVE' }, select: { id: true, orgId: true } });
    const orgDefault = new Map<string, QuietHours>();
    for (const u of users) if (!orgDefault.has(u.orgId)) orgDefault.set(u.orgId, policyQuietHours((await this.policy.get(u.orgId)).notify.defaultQuietHours));

    const now = new Date();
    const sendNow = new Set<string>();
    const later = new Map<number, string[]>(); // delay → users
    for (const u of users) {
      const s = byUser.get(u.id);
      const prefs: NotifyPrefs = { ...DEFAULT_NOTIFY_PREFS, ...((s?.notifyPrefs ?? {}) as Partial<NotifyPrefs>) };
      if (data.pref && prefs[data.pref] === false) continue;
      const quiet: QuietHours = s ? { enabled: s.quietEnabled, start: s.quietStart, end: s.quietEnd } : orgDefault.get(u.orgId)!;
      const delay = data.urgent || data.deferred ? 0 : quietDelayMs(now, quiet);
      if (delay === 0) sendNow.add(u.id);
      else later.set(delay, [...(later.get(delay) ?? []), u.id]);
    }

    for (const [delay, ids] of later) {
      await this.queue.add('push', { ...data, userIds: ids, deferred: true } satisfies PushJob, { delay: delay + DEFER_SLACK_MS, removeOnComplete: true, removeOnFail: 100 });
    }

    const payload = JSON.stringify({ title: data.title, body: data.body, link: data.link ?? '/notifications', tag: data.tag ?? undefined });
    const targets = subs.filter((s) => sendNow.has(s.userId));
    let sent = 0;
    const dead: string[] = [];
    for (let i = 0; i < targets.length; i += SEND_CONCURRENCY) {
      await Promise.all(
        targets.slice(i, i + SEND_CONCURRENCY).map(async (s) => {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: PUSH_TTL_S, timeout: PUSH_TIMEOUT_MS, urgency: data.urgent ? 'high' : 'normal' });
            sent++;
          } catch (err) {
            const status = err instanceof WebPushError ? err.statusCode : 0;
            if (status === 404 || status === 410) dead.push(s.id);
            else this.logger.warn(`push failed (status ${status || 'network'})`);
          }
        }),
      );
    }
    if (dead.length) await this.prisma.pushSubscription.deleteMany({ where: { id: { in: dead } } });
    // Delivery rate on Admin › System; expired subscriptions (404/410) are not delivery failures.
    await this.stats.add('push', 'delivered', sent).catch(() => undefined);
    await this.stats.add('push', 'failed', targets.length - sent - dead.length).catch(() => undefined);
    return { sent, deferred: [...later.values()].reduce((n, l) => n + l.length, 0), removed: dead.length };
  }
}
