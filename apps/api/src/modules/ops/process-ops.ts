import { InjectQueue, WorkerHost } from '@nestjs/bullmq';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Type,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { PrismaService } from '../../database/prisma.service';
import { JobStatsService } from '../../queue/job-stats.service';
import { Q, QueueName } from '../../queue/queues';
import { REDIS } from '../../redis/redis.module';
import { HeartbeatPublisher, readHeartbeats } from './heartbeat';
import { SCHEDULE_TZ, SCHEDULES } from './jobs.catalog';
import { isClassHours, uptimeKey } from './uptime.logic';

const PROBE_EVERY_MS = 60_000;
const UPTIME_KEEP_S = 40 * 86_400;

/** API process: publishes its heartbeat (sockets, CPU, recent p95s) for Admin › System. */
@Injectable()
export class ApiOps implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly heartbeat: HeartbeatPublisher;

  constructor(@Inject(REDIS) redis: Redis) {
    this.heartbeat = new HeartbeatPublisher(redis, 'api');
  }

  onApplicationBootstrap() {
    this.heartbeat.start();
  }

  async onApplicationShutdown() {
    await this.heartbeat.stop();
  }
}

/** Every BullMQ processor class of the worker; set by WorkerModule so this file does not import them. */
export const WORKER_PROCESSOR_CLASSES = Symbol('WORKER_PROCESSOR_CLASSES');

/**
 * Worker process: heartbeat, the repeatable schedules (retention, backups, cleanup), completion
 * counts for "Done · 1 h", and the class-hours uptime probe.
 */
@Injectable()
export class WorkerOps implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WorkerOps.name);
  private readonly heartbeat: HeartbeatPublisher;
  private probeTimer?: NodeJS.Timeout;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly prisma: PrismaService,
    private readonly stats: JobStatsService,
    private readonly moduleRef: ModuleRef,
    @InjectQueue(Q.maintenance) private readonly maintenance: Queue,
    @Inject(WORKER_PROCESSOR_CLASSES) private readonly processors: Type<WorkerHost>[],
  ) {
    this.heartbeat = new HeartbeatPublisher(redis, 'worker');
  }

  async onApplicationBootstrap() {
    // Backups and restore tests run inside a worker; if no other worker copy is alive, a run still
    // marked "running" was cut off by a crash or restart and would block the next one for hours.
    if ((await readHeartbeats(this.redis, 'worker').catch(() => [])).length === 0)
      await this.prisma.backupRun
        .updateMany({
          where: { status: 'running' },
          data: {
            status: 'failed',
            note: 'Interrupted: the worker restarted during this run.',
            finishedAt: new Date(),
          },
        })
        .catch((e: Error) =>
          this.logger.warn(`could not close interrupted backup runs: ${e.message}`),
        );
    this.heartbeat.start();
    for (const cls of this.processors) {
      const worker = this.moduleRef.get(cls, { strict: false }).worker;
      worker.on(
        'completed',
        (job) => void this.stats.add(worker.name as QueueName, job.name).catch(() => undefined),
      );
    }
    for (const s of SCHEDULES)
      await this.maintenance.upsertJobScheduler(
        s.name,
        { pattern: s.pattern, tz: SCHEDULE_TZ },
        {
          name: s.name,
          opts: {
            attempts: s.attempts,
            backoff: { type: 'exponential', delay: 60_000 },
            removeOnComplete: 50,
            removeOnFail: 50,
          },
        },
      );
    // A schedule dropped from the catalog (e.g. M11's retention-locations) would keep firing with
    // no handler; remove it.
    const scheduled = new Set(SCHEDULES.map((s) => s.name));
    for (const j of await this.maintenance.getJobSchedulers())
      if (!scheduled.has(j.key)) await this.maintenance.removeJobScheduler(j.key);
    this.probeTimer = setInterval(
      () => void this.probe().catch((e: Error) => this.logger.warn(`uptime probe: ${e.message}`)),
      PROBE_EVERY_MS,
    );
    this.probeTimer.unref();
  }

  async onApplicationShutdown() {
    clearInterval(this.probeTimer);
    await this.heartbeat.stop();
  }

  /**
   * One sample per minute during class hours, whichever worker copy gets the minute first:
   * "up" means at least one API copy is alive and Postgres answers.
   */
  private async probe(now = new Date()) {
    if (!isClassHours(now)) return;
    const minute = Math.floor(now.getTime() / 60_000);
    if ((await this.redis.set(`uptime:tick:${minute}`, '1', 'EX', 120, 'NX')) !== 'OK') return;
    const [api, pg] = await Promise.all([
      readHeartbeats(this.redis, 'api').then((h) => h.length > 0),
      Promise.race([
        this.prisma.$queryRaw`SELECT 1`.then(() => true),
        new Promise<boolean>((r) => setTimeout(() => r(false), 3000)),
      ]).catch(() => false),
    ]);
    const key = uptimeKey(now);
    await this.redis
      .multi()
      .hincrby(key, 'total', 1)
      .hincrby(key, 'ok', api && pg ? 1 : 0)
      .expire(key, UPTIME_KEEP_S)
      .exec();
  }
}
