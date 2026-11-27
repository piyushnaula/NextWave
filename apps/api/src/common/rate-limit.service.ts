import { Global, Inject, Injectable, Module } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { AppError } from './errors/app-error';

/**
 * Fixed-window counters in Redis (INCR + EXPIRE in one MULTI).
 * Simple and shared across API instances; good enough for abuse limits.
 */
@Injectable()
export class RateLimitService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Returns the count in the current window after incrementing. */
  async hit(key: string, windowS: number): Promise<{ count: number; ttl: number }> {
    const k = `rl:${key}`;
    const res = await this.redis.multi().incr(k).expire(k, windowS, 'NX').ttl(k).exec();
    const count = Number(res?.[0]?.[1] ?? 0);
    const ttl = Number(res?.[2]?.[1] ?? windowS);
    return { count, ttl: ttl > 0 ? ttl : windowS };
  }

  /** Throws 429 when more than `limit` hits happen within `windowS`. */
  async enforce(key: string, limit: number, windowS: number, message = 'Too many requests. Please wait a moment.') {
    const { count, ttl } = await this.hit(key, windowS);
    if (count > limit) throw AppError.tooMany(message, ttl);
  }

  async reset(key: string) {
    await this.redis.del(`rl:${key}`);
  }
}

@Global()
@Module({ providers: [RateLimitService], exports: [RateLimitService] })
export class RateLimitModule {}
