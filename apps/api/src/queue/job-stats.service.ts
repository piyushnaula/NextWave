import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';

const BUCKET_MS = 5 * 60_000;
const BUCKETS_PER_HOUR = 12;

const key = (queue: string, bucket: number) => `jobstats:${queue}:${bucket}`;

/**
 * Counters for Admin › System: "Done · 1 h" per job and push delivery. Many jobs are removed
 * from BullMQ on completion (push, canvas flush), so their count cannot be read back from the
 * queue; the worker counts them here in 5-minute Redis buckets instead (cheap, self-expiring,
 * shared by all worker copies). `scope` is a queue name, or `push` for delivery results.
 */
@Injectable()
export class JobStatsService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async add(scope: string, field: string, n = 1, now = Date.now()) {
    if (n <= 0) return;
    const k = key(scope, Math.floor(now / BUCKET_MS));
    await this.redis
      .multi()
      .hincrby(k, field, n)
      .pexpire(k, 2 * 3_600_000)
      .exec();
  }

  /** Totals per `scope:field` over the last hour (the current bucket plus the 11 before it). */
  async lastHour(queues: readonly string[], now = Date.now()): Promise<Map<string, number>> {
    const current = Math.floor(now / BUCKET_MS);
    const pipe = this.redis.pipeline();
    for (const q of queues)
      for (let i = 0; i < BUCKETS_PER_HOUR; i++) pipe.hgetall(key(q, current - i));
    const res = (await pipe.exec()) ?? [];
    const out = new Map<string, number>();
    let i = 0;
    for (const q of queues)
      for (let b = 0; b < BUCKETS_PER_HOUR; b++) {
        const [err, hash] = res[i++] ?? [];
        if (err || !hash) continue;
        for (const [name, n] of Object.entries(hash as Record<string, string>))
          out.set(`${q}:${name}`, (out.get(`${q}:${name}`) ?? 0) + Number(n));
      }
    return out;
  }
}
