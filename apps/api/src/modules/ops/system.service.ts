import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  FailedJob,
  JobRef,
  LatencyKpi,
  ServiceTile,
  SystemJobRow,
  SystemOverview,
} from '@nextwave/shared';
import { Job, JobType, Queue } from 'bullmq';
import Redis from 'ioredis';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { AppConfig } from '../../config/config.module';
import { PrismaService } from '../../database/prisma.service';
import { LATENCY, LatencyKind } from '../../metrics/metrics';
import { FeatureFlagsService } from '../../policy/feature-flags.service';
import { JobStatsService } from '../../queue/job-stats.service';
import { ALL_QUEUES, Q, QueueName } from '../../queue/queues';
import { REDIS } from '../../redis/redis.module';
import { StorageService } from '../../storage/storage.service';
import { LiveKitService } from '../meetings/livekit.service';
import { RESTORE_STALE_DAYS, toBackupDto } from './backup.service';
import { Heartbeat, readHeartbeats } from './heartbeat';
import { JOB_CATALOG, jobAction } from './jobs.catalog';
import { UPTIME_GOAL_PCT, uptimeKey, uptimePct } from './uptime.logic';

const WAITING: JobType[] = ['waiting', 'delayed', 'prioritized', 'paused', 'waiting-children'];
/** Upper bound of jobs read per queue and state for the counts (the page is a glance, not an audit). */
const SCAN = 1000;
const RETRY_MAX = 500;
const FAILED_SHOWN = 50;

const mb = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : bytes >= 1024 ** 2
      ? `${Math.round(bytes / 1024 ** 2)} MB`
      : `${Math.round(bytes / 1024)} KB`;
const fmt = (n: number) => n.toLocaleString('en-IN');

async function timed<T>(
  fn: () => Promise<T>,
  timeoutMs = 3000,
): Promise<{ ok: true; ms: number; value: T } | { ok: false; ms: number }> {
  const start = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    const value = await Promise.race([
      fn(),
      new Promise<never>(
        (_, rej) => (timer = setTimeout(() => rej(new Error('timeout')), timeoutMs)),
      ),
    ]);
    return { ok: true, ms: Date.now() - start, value };
  } catch {
    return { ok: false, ms: Date.now() - start };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Admin › System: one read that answers "is everything up during class hours?". Every probe has
 * a timeout and a failure only turns its own tile red, so the page still loads while a
 * dependency is down (which is exactly when it is needed).
 */
const NO_BACKUP_INFO: SystemOverview['backups'] = {
  lastBackup: null,
  lastRestoreTest: null,
  restoreStaleDays: RESTORE_STALE_DAYS,
  running: { backup: false, restoreTest: false },
  recent: [],
};

@Injectable()
export class SystemService {
  private readonly queues: Record<QueueName, Queue>;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly storage: StorageService,
    private readonly livekit: LiveKitService,
    private readonly flags: FeatureFlagsService,
    private readonly stats: JobStatsService,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
    @InjectQueue(Q.attendance) attendance: Queue,
    @InjectQueue(Q.notify) notify: Queue,
    @InjectQueue(Q.canvas) canvas: Queue,
    @InjectQueue(Q.media) media: Queue,
    @InjectQueue(Q.maintenance) maintenance: Queue,
    @InjectQueue(Q.roster) roster: Queue,
  ) {
    this.queues = { attendance, notify, canvas, media, maintenance, roster };
  }

  queue(name: QueueName): Queue {
    return this.queues[name];
  }

  async overview(): Promise<SystemOverview> {
    const [api, workers, jobs, uptime, backups] = await Promise.all([
      readHeartbeats(this.redis, 'api').catch(() => [] as Heartbeat[]),
      readHeartbeats(this.redis, 'worker').catch(() => [] as Heartbeat[]),
      this.jobs().catch(() => [] as SystemJobRow[]),
      this.redis.hgetall(uptimeKey(new Date())).catch(() => ({}) as Record<string, string>),
      // Postgres down must not take the whole page down: the tile says so instead.
      this.backups().catch(() => NO_BACKUP_INFO),
    ]);
    const services = await this.services(api, workers, jobs);
    const latency = (k: LatencyKind): LatencyKpi => {
      const p95s = api.map((h) => h.p95[k]).filter((v): v is number => v !== null);
      return {
        p95Ms: p95s.length ? Math.max(...p95s) : null,
        targetMs: LATENCY[k].targetMs,
        samples: api.reduce((n, h) => n + h.samples[k], 0),
      };
    };
    const total = Number(uptime.total ?? 0);
    return {
      at: new Date().toISOString(),
      kpis: {
        online: api.reduce((n, h) => n + h.sockets, 0),
        chat: latency('chat'),
        canvas: latency('canvas'),
        uptime: {
          pct: uptimePct(Number(uptime.ok ?? 0), total),
          minutes: total,
          goalPct: UPTIME_GOAL_PCT,
        },
      },
      services,
      videoDegraded: services.find((s) => s.key === 'livekit')?.status !== 'ok',
      jobs,
      backups,
      grafanaUrl: this.config.env.GRAFANA_URL || null,
    };
  }

  // ── services ──

  private async services(
    api: Heartbeat[],
    workers: Heartbeat[],
    jobs: SystemJobRow[],
  ): Promise<ServiceTile[]> {
    const [pg, redis, storage, files, livekit, push, flags] = await Promise.all([
      timed(
        () => this.prisma.$queryRaw<{ used: number; max: number }[]>`
        SELECT count(*)::int AS used, current_setting('max_connections')::int AS max
        FROM pg_stat_activity WHERE datname = current_database()`,
      ),
      timed(() => this.redis.info('memory')),
      timed(() => this.storage.ping()),
      this.prisma.media
        .aggregate({ where: { status: 'READY' }, _sum: { sizeBytes: true } })
        .catch(() => null),
      timed(() => this.livekit.roomCount()),
      this.stats.lastHour(['push']).catch(() => new Map<string, number>()),
      this.flags.all().catch(() => ({ push: true }) as Record<string, boolean>),
    ]);
    const tiles: ServiceTile[] = api.map((h, i) => ({
      key: `api:${h.id}`,
      name: `API copy ${i + 1}`,
      status: h.cpuPct > 85 ? 'slow' : 'ok',
      detail: `CPU ${h.cpuPct}% · ${h.rssMb} MB · /health ok`,
    }));

    tiles.push(
      pg.ok
        ? {
            key: 'postgres',
            name: 'PostgreSQL',
            status: pg.ms > 200 ? 'slow' : 'ok',
            detail: `connections ${pg.value[0]?.used ?? '?'}/${pg.value[0]?.max ?? '?'} · ${pg.ms} ms`,
          }
        : { key: 'postgres', name: 'PostgreSQL', status: 'down', detail: 'not answering' },
    );
    if (redis.ok) {
      const used = Number(/used_memory:(\d+)/.exec(redis.value)?.[1] ?? 0);
      const max = Number(/maxmemory:(\d+)/.exec(redis.value)?.[1] ?? 0);
      tiles.push({
        key: 'redis',
        name: 'Redis',
        status: redis.ms > 100 ? 'slow' : 'ok',
        detail: `${max ? `memory ${Math.round((used / max) * 100)}%` : `${mb(used)} used`} · ${redis.ms} ms`,
      });
    } else tiles.push({ key: 'redis', name: 'Redis', status: 'down', detail: 'not answering' });
    tiles.push({
      key: 'storage',
      name: 'File storage',
      status: storage.ok && storage.value ? 'ok' : 'down',
      detail:
        storage.ok && storage.value
          ? `${mb(Number(files?._sum.sizeBytes ?? 0))} in files`
          : 'not answering',
    });
    tiles.push(
      livekit.ok
        ? {
            key: 'livekit',
            name: 'LiveKit video',
            status: livekit.ms > 1500 ? 'slow' : 'ok',
            detail: `${livekit.ms > 1500 ? 'slow · ' : ''}${livekit.value} room${livekit.value === 1 ? '' : 's'} · ${livekit.ms} ms`,
          }
        : { key: 'livekit', name: 'LiveKit video', status: 'down', detail: 'not answering' },
    );
    const done = jobs.reduce((n, j) => n + j.done1h, 0);
    const waiting = jobs.reduce((n, j) => n + j.waiting, 0);
    tiles.push(
      workers.length
        ? {
            key: 'worker',
            name: 'Worker',
            status: done === 0 && waiting > 0 ? 'slow' : 'ok',
            detail: `${workers.length} cop${workers.length === 1 ? 'y' : 'ies'} · ${done ? `${fmt(done)} jobs in 1 h` : 'idle'}`,
          }
        : {
            key: 'worker',
            name: 'Worker',
            status: 'down',
            detail: `not running${waiting ? ` · ${fmt(waiting)} jobs waiting` : ''}`,
          },
    );
    const delivered = push.get('push:delivered') ?? 0;
    const failed = push.get('push:failed') ?? 0;
    const vapid = !!(this.config.env.VAPID_PUBLIC_KEY && this.config.env.VAPID_PRIVATE_KEY);
    tiles.push(
      !vapid
        ? {
            key: 'push',
            name: 'Push (Web)',
            status: 'off',
            detail: 'not configured (in-app alerts still work)',
          }
        : !flags.push
          ? { key: 'push', name: 'Push (Web)', status: 'off', detail: 'switched off' }
          : delivered + failed === 0
            ? {
                key: 'push',
                name: 'Push (Web)',
                status: 'ok',
                detail: 'no pushes in the last hour',
              }
            : {
                key: 'push',
                name: 'Push (Web)',
                status: delivered / (delivered + failed) < 0.9 ? 'slow' : 'ok',
                detail: `${Math.floor((delivered / (delivered + failed)) * 100)}% delivered · ${fmt(delivered + failed)} in 1 h`,
              },
    );
    return tiles;
  }

  // ── jobs ──

  private async scan(q: Queue, types: JobType[], max = SCAN): Promise<Job[]> {
    return (await q.getJobs(types, 0, max - 1)).filter((j): j is Job => !!j);
  }

  async jobs(): Promise<SystemJobRow[]> {
    const done = await this.stats.lastHour(ALL_QUEUES);
    const counts = new Map<string, { waiting: number; failed: number }>();
    const bump = (k: string, field: 'waiting' | 'failed') => {
      const c = counts.get(k) ?? { waiting: 0, failed: 0 };
      c[field]++;
      counts.set(k, c);
    };
    for (const name of ALL_QUEUES) {
      const q = this.queues[name];
      const [waiting, failed] = await Promise.all([
        this.scan(q, WAITING),
        this.scan(q, ['failed']),
      ]);
      // The next run of a schedule sits in "delayed"; it is not a backlog.
      for (const j of waiting) if (!j.repeatJobKey) bump(`${name}:${j.name}`, 'waiting');
      for (const j of failed) bump(`${name}:${j.name}`, 'failed');
    }
    const keys = new Set([
      ...JOB_CATALOG.map((j) => `${j.queue}:${j.name}`),
      ...counts.keys(),
      ...[...done.keys()].filter((k) => !k.startsWith('push:')),
    ]);
    return [...keys].map((k) => {
      const [queue, name] = k.split(':') as [QueueName, string];
      const known = JOB_CATALOG.find((j) => j.queue === queue && j.name === name);
      const c = counts.get(k) ?? { waiting: 0, failed: 0 };
      return {
        queue,
        name,
        label: known?.label ?? name,
        waiting: c.waiting,
        done1h: done.get(k) ?? 0,
        failed: c.failed,
        action: jobAction(known, c.failed),
      };
    });
  }

  async failedJobs(ref: JobRef): Promise<FailedJob[]> {
    const failed = await this.scan(this.queues[ref.queue], ['failed']);
    return failed
      .filter((j) => j.name === ref.name)
      .slice(0, FAILED_SHOWN)
      .map((j) => ({
        id: String(j.id),
        name: j.name,
        attempts: j.attemptsMade,
        failedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
        // The reason only: job data can hold user ids and message text.
        reason: (j.failedReason ?? 'unknown').slice(0, 300),
      }));
  }

  async retryFailed(actor: AuthUser, ref: JobRef): Promise<{ retried: number }> {
    const known = JOB_CATALOG.find((j) => j.queue === ref.queue && j.name === ref.name);
    if (!known?.retry)
      throw AppError.unprocessable(
        ErrorCode.VALIDATION,
        'This job cannot be retried from here. See the failures and fix the cause first.',
      );
    const failed = (await this.scan(this.queues[ref.queue], ['failed']))
      .filter((j) => j.name === ref.name)
      .slice(0, RETRY_MAX);
    let retried = 0;
    for (const j of failed) {
      try {
        await j.retry('failed');
        retried++;
      } catch {
        // Removed or retried by someone else in the meantime.
      }
    }
    await this.audit.log({
      actorId: actor.id,
      action: 'system.jobs.retry',
      entityType: 'queue',
      entityId: `${ref.queue}:${ref.name}`,
      summary: `retried ${retried} failed “${known.label}” jobs`,
    });
    return { retried };
  }

  // ── backups ──

  async backups(): Promise<SystemOverview['backups']> {
    const [lastBackup, lastRestoreTest, recent, running] = await Promise.all([
      this.prisma.backupRun.findFirst({
        where: { kind: 'BACKUP', status: 'ok' },
        orderBy: { startedAt: 'desc' },
      }),
      this.prisma.backupRun.findFirst({
        where: { kind: 'RESTORE_TEST', status: { in: ['ok', 'failed'] } },
        orderBy: { startedAt: 'desc' },
      }),
      this.prisma.backupRun.findMany({
        where: { status: { not: 'pruned' } },
        orderBy: { startedAt: 'desc' },
        take: 6,
      }),
      this.prisma.backupRun.findMany({
        where: { status: 'running', startedAt: { gt: new Date(Date.now() - 2 * 3_600_000) } },
        select: { kind: true },
      }),
    ]);
    return {
      lastBackup: lastBackup ? toBackupDto(lastBackup) : null,
      lastRestoreTest: lastRestoreTest ? toBackupDto(lastRestoreTest) : null,
      restoreStaleDays: RESTORE_STALE_DAYS,
      running: {
        backup: running.some((r) => r.kind === 'BACKUP'),
        restoreTest: running.some((r) => r.kind === 'RESTORE_TEST'),
      },
      recent: recent.map(toBackupDto),
    };
  }

  /** Queues a backup or restore test now; the worker runs it and the page polls the result. */
  async enqueue(actor: AuthUser, name: 'backup' | 'restore-test') {
    const { running } = await this.backups();
    if (name === 'backup' ? running.backup : running.restoreTest)
      throw AppError.conflict(
        ErrorCode.CONFLICT,
        name === 'backup' ? 'A backup is already running.' : 'A restore test is already running.',
      );
    // One manual run per minute even on double clicks (the job id dedupes while it exists).
    await this.queues.maintenance.add(
      name,
      { actorId: actor.id },
      {
        jobId: `${name}-manual-${Math.floor(Date.now() / 60_000)}`,
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: 20,
      },
    );
    return { queued: true };
  }
}
