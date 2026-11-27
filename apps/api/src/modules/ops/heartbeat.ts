import type Redis from 'ioredis';
import { hostname } from 'node:os';
import { LatencyKind, LATENCY, recentP95, socketsGauge } from '../../metrics/metrics';

export type ProcessRole = 'api' | 'worker';

/** What each API / worker copy reports every few seconds (Admin › System service tiles and KPIs). */
export interface Heartbeat {
  id: string;
  role: ProcessRole;
  startedAt: string;
  at: number;
  cpuPct: number;
  rssMb: number;
  sockets: number;
  p95: Record<LatencyKind, number | null>;
  samples: Record<LatencyKind, number>;
}

const EVERY_MS = 10_000;
/** A copy that missed three beats is shown as gone. */
export const STALE_MS = 30_000;
const setKey = (role: ProcessRole) => `hb:${role}`;
const beatKey = (role: ProcessRole, id: string) => `hb:${role}:${id}`;

/**
 * Publishes this process's heartbeat to Redis. Each copy writes its own key with a TTL, so a
 * crashed copy disappears on its own; the set only lists ids to look up.
 */
export class HeartbeatPublisher {
  readonly id = `${hostname()}:${process.pid}`;
  private readonly startedAt = new Date().toISOString();
  private timer?: NodeJS.Timeout;
  private lastCpu = process.cpuUsage();
  private lastAt = process.hrtime.bigint();

  constructor(
    private readonly redis: Redis,
    private readonly role: ProcessRole,
  ) {}

  start() {
    void this.beat();
    this.timer = setInterval(() => void this.beat(), EVERY_MS);
    this.timer.unref();
  }

  async stop() {
    clearInterval(this.timer);
    await this.redis
      .multi()
      .del(beatKey(this.role, this.id))
      .srem(setKey(this.role), this.id)
      .exec()
      .catch(() => undefined);
  }

  private cpuPct(): number {
    const now = process.hrtime.bigint();
    const cpu = process.cpuUsage(this.lastCpu);
    const wallUs = Number(now - this.lastAt) / 1000;
    this.lastCpu = process.cpuUsage();
    this.lastAt = now;
    return wallUs > 0 ? Math.round(((cpu.user + cpu.system) / wallUs) * 100) : 0;
  }

  private async beat() {
    const sockets = this.role === 'api' ? ((await socketsGauge.get()).values[0]?.value ?? 0) : 0;
    const hb: Heartbeat = {
      id: this.id,
      role: this.role,
      startedAt: this.startedAt,
      at: Date.now(),
      cpuPct: this.cpuPct(),
      rssMb: Math.round(process.memoryUsage().rss / 1048576),
      sockets,
      p95: recentP95(),
      samples: {
        chat: LATENCY.chat.window.count(),
        canvas: LATENCY.canvas.window.count(),
      },
    };
    // Best effort: a Redis blip only makes this copy look stale for a beat.
    await this.redis
      .multi()
      .set(beatKey(this.role, this.id), JSON.stringify(hb), 'PX', STALE_MS)
      .sadd(setKey(this.role), this.id)
      .exec()
      .catch(() => undefined);
  }
}

/** Live copies of a role, oldest first; forgets ids whose key expired. */
export async function readHeartbeats(
  redis: Redis,
  role: ProcessRole,
  now = Date.now(),
): Promise<Heartbeat[]> {
  const ids = await redis.smembers(setKey(role));
  if (!ids.length) return [];
  const raw = await redis.mget(ids.map((id) => beatKey(role, id)));
  const gone = ids.filter((_, i) => !raw[i]);
  if (gone.length) await redis.srem(setKey(role), ...gone);
  return raw
    .filter((r): r is string => !!r)
    .map((r) => JSON.parse(r) as Heartbeat)
    .filter((h) => now - h.at < STALE_MS)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}
