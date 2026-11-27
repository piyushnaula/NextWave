import { Inject, Injectable } from '@nestjs/common';
import { Ev } from '@nextwave/shared';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { RealtimeService } from './realtime.service';

/**
 * Online presence: a Redis set of socket ids per user. A user is online while the set is
 * non-empty (multiple tabs/devices). Keys expire so a crashed instance cannot leave a user
 * "online" forever.
 */
@Injectable()
export class PresenceService {
  private static readonly TTL_S = 120;
  /** Who should hear that a user came online / went offline (set by the chat module). */
  private audience: (userId: string) => Promise<string[]> = async () => [];

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly realtime: RealtimeService,
  ) {}

  async connected(userId: string, socketId: string) {
    const key = `presence:${userId}`;
    const [[, added]] = (await this.redis.multi().sadd(key, socketId).expire(key, PresenceService.TTL_S).exec()) as [
      [unknown, number],
    ];
    if (added && (await this.redis.scard(key)) === 1) await this.announce(userId, true);
  }

  async disconnected(userId: string, socketId: string) {
    const key = `presence:${userId}`;
    await this.redis.srem(key, socketId);
    if ((await this.redis.scard(key)) === 0) await this.announce(userId, false);
  }

  setAudience(fn: (userId: string) => Promise<string[]>) {
    this.audience = fn;
  }

  private async announce(userId: string, online: boolean) {
    try {
      const to = await this.audience(userId);
      if (to.length) this.realtime.toUser(to, Ev.presenceUpdate, { userId, online });
    } catch {
      // Presence is cosmetic; never fail a connection over it.
    }
  }

  /** Refresh TTL (called on socket activity). */
  async touch(userId: string) {
    await this.redis.expire(`presence:${userId}`, PresenceService.TTL_S);
  }

  async isOnline(userIds: string[]): Promise<Record<string, boolean>> {
    if (!userIds.length) return {};
    const pipe = this.redis.pipeline();
    for (const id of userIds) pipe.scard(`presence:${id}`);
    const res = (await pipe.exec()) ?? [];
    return Object.fromEntries(userIds.map((id, i) => [id, Number(res[i]?.[1] ?? 0) > 0]));
  }
}
