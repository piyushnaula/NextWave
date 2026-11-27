import { Inject, Injectable } from '@nestjs/common';
import type { CanvasElement } from '@nextwave/shared';
import Redis from 'ioredis';
import { REDIS } from '../../redis/redis.module';

/** What we keep per element in the live board. */
export interface StoredElement {
  el: CanvasElement;
  ownerId: string;
  updatedBy: string;
  at: string;
  deletedBy?: string | null;
  /** Set when "Clear board" hid it (board seq at the clear); a marker that keeps it out of "Erased items". */
  clearedBySeq?: number | null;
}

export interface LogEntry {
  seq: number;
  elementId: string | null;
  actorId: string;
  action: string;
  version: number | null;
  reason: string | null;
  data: unknown;
  at: string;
}

export interface ElementWrite {
  id: string;
  /** Version the decision was made against (-1 = must not exist yet). */
  expected: number;
  stored: StoredElement;
}

const k = (b: string) => ({
  meta: `cv:${b}:meta`,
  el: `cv:${b}:el`,
  ver: `cv:${b}:ver`,
  seq: `cv:${b}:seq`,
  log: `cv:${b}:log`,
  dirty: `cv:${b}:dirty`,
  blocked: `cv:${b}:blocked`,
  rej: `cv:${b}:rej`,
  load: `cv:${b}:loading`,
  flush: `cv:${b}:flushlock`,
});
export const ACTIVE_BOARDS = 'cv:active';
/** The host has this meeting's board open. Expires on its own if the host vanishes mid-meeting. */
const hostOnKey = (meetingId: string) => `cv:host-on:${meetingId}`;
const HOST_ON_TTL_S = 3 * 3600;

/**
 * Atomic apply: every expected version must still match (compare-and-set), then all element
 * writes, one seq from the board counter, one log entry, dirty + active markers — or nothing.
 * The log entry JSON is built by the caller and the seq is spliced in as text, so Lua never
 * touches element JSON (no cjson round-trips of large numbers).
 */
const APPLY = `
local n = tonumber(ARGV[3])
for i = 0, n - 1 do
  local id = ARGV[4 + i * 4]
  local expected = tonumber(ARGV[5 + i * 4])
  local cur = redis.call('HGET', KEYS[2], id)
  local curv = -1
  if cur then curv = tonumber(cur) end
  if curv ~= expected then return -1 end
end
local seq = redis.call('INCR', KEYS[3])
for i = 0, n - 1 do
  local id = ARGV[4 + i * 4]
  redis.call('HSET', KEYS[2], id, ARGV[6 + i * 4])
  redis.call('HSET', KEYS[1], id, ARGV[7 + i * 4])
  redis.call('SADD', KEYS[6], id)
end
redis.call('RPUSH', KEYS[4], '{"seq":' .. seq .. ',' .. ARGV[2])
redis.call('SADD', KEYS[5], ARGV[1])
return seq
`;

/**
 * Live board in Redis (ADR-0002): elements, versions, the seq counter and the change log.
 * Postgres is the durable copy, written by the flusher every ~2 s and at meeting end.
 */
@Injectable()
export class CanvasStore {
  constructor(@Inject(REDIS) readonly redis: Redis) {}

  keys = k;

  /** Marks the host on / off the board; true only when the state actually changed (so it is announced once). */
  async setHostOnBoard(meetingId: string, on: boolean): Promise<boolean> {
    const key = hostOnKey(meetingId);
    if (!on) return (await this.redis.del(key)) === 1;
    const created = (await this.redis.set(key, '1', 'EX', HOST_ON_TTL_S, 'NX')) === 'OK';
    if (!created) await this.redis.expire(key, HOST_ON_TTL_S);
    return created;
  }

  async hostOnBoard(meetingId: string) {
    return (await this.redis.exists(hostOnKey(meetingId))) === 1;
  }

  async isLoaded(boardId: string) {
    return (await this.redis.exists(k(boardId).meta)) === 1;
  }

  /** One loader per board (others wait for it). Returns false if another process is loading. */
  async tryLoadLock(boardId: string) {
    return (await this.redis.set(k(boardId).load, '1', 'PX', 15_000, 'NX')) === 'OK';
  }

  async load(
    boardId: string,
    init: {
      meta: Record<string, string>;
      seq: number;
      elements: StoredElement[];
      blocked: string[];
    },
  ) {
    const kk = k(boardId);
    const m = this.redis.multi();
    m.del(kk.el, kk.ver, kk.blocked);
    for (const s of init.elements) {
      m.hset(kk.el, s.el.id, JSON.stringify(s));
      m.hset(kk.ver, s.el.id, String(s.el.version));
    }
    if (init.blocked.length) m.sadd(kk.blocked, ...init.blocked);
    m.set(kk.seq, String(init.seq));
    m.hset(kk.meta, init.meta);
    m.del(kk.load);
    await m.exec();
  }

  async meta(boardId: string) {
    return this.redis.hgetall(k(boardId).meta);
  }

  async setMeta(boardId: string, fields: Record<string, string>) {
    await this.redis.hset(k(boardId).meta, fields);
  }

  async seq(boardId: string) {
    return Number((await this.redis.get(k(boardId).seq)) ?? 0);
  }

  async get(boardId: string, ids: string[]): Promise<Map<string, StoredElement>> {
    const out = new Map<string, StoredElement>();
    if (!ids.length) return out;
    const rows = await this.redis.hmget(k(boardId).el, ...ids);
    rows.forEach((r, i) => r && out.set(ids[i]!, JSON.parse(r) as StoredElement));
    return out;
  }

  async all(boardId: string): Promise<StoredElement[]> {
    const rows = await this.redis.hvals(k(boardId).el);
    return rows.map((r) => JSON.parse(r) as StoredElement);
  }

  async count(boardId: string) {
    return this.redis.hlen(k(boardId).el);
  }

  async isBlocked(boardId: string, userId: string) {
    return (await this.redis.sismember(k(boardId).blocked, userId)) === 1;
  }

  async blocked(boardId: string) {
    return this.redis.smembers(k(boardId).blocked);
  }

  async setBlocked(boardId: string, userId: string, blocked: boolean) {
    if (blocked) await this.redis.sadd(k(boardId).blocked, userId);
    else await this.redis.srem(k(boardId).blocked, userId);
  }

  /** Compare-and-set apply. Returns the new seq, or -1 when a version moved underneath us. */
  async apply(
    boardId: string,
    writes: ElementWrite[],
    log: Omit<LogEntry, 'seq'>,
  ): Promise<number> {
    const kk = k(boardId);
    const rest = JSON.stringify(log).slice(1); // '{' is re-added with the seq in Lua
    const argv: string[] = [boardId, rest, String(writes.length)];
    for (const w of writes)
      argv.push(w.id, String(w.expected), String(w.stored.el.version), JSON.stringify(w.stored));
    const r = await this.redis.eval(
      APPLY,
      6,
      kk.el,
      kk.ver,
      kk.seq,
      kk.log,
      ACTIVE_BOARDS,
      kk.dirty,
      ...argv,
    );
    return Number(r);
  }

  /** Counts a rejected attempt on an element ("Blocked tries 1 (Neha)"). */
  async noteRejection(boardId: string, elementId: string, actorId: string) {
    const kk = k(boardId);
    const cur = await this.redis.hget(kk.rej, elementId);
    const v = cur
      ? (JSON.parse(cur) as { count: number; actors: string[] })
      : { count: 0, actors: [] };
    v.count += 1;
    if (!v.actors.includes(actorId)) v.actors.push(actorId);
    await this.redis.hset(kk.rej, elementId, JSON.stringify(v));
  }

  async rejections(boardId: string, elementId: string) {
    const cur = await this.redis.hget(k(boardId).rej, elementId);
    return cur
      ? (JSON.parse(cur) as { count: number; actors: string[] })
      : { count: 0, actors: [] as string[] };
  }

  // ── flusher side ──

  async lockFlush(boardId: string) {
    return (await this.redis.set(k(boardId).flush, '1', 'PX', 20_000, 'NX')) === 'OK';
  }
  async unlockFlush(boardId: string) {
    await this.redis.del(k(boardId).flush);
  }

  async readLog(boardId: string, max: number): Promise<LogEntry[]> {
    return (await this.redis.lrange(k(boardId).log, 0, max - 1)).map(
      (r) => JSON.parse(r) as LogEntry,
    );
  }
  async trimLog(boardId: string, n: number) {
    if (n > 0) await this.redis.ltrim(k(boardId).log, n, -1);
  }
  async popDirty(boardId: string, max: number) {
    return (await this.redis.spop(k(boardId).dirty, max)) as string[];
  }
  async pendingWork(boardId: string) {
    const kk = k(boardId);
    const [l, d] = await Promise.all([this.redis.llen(kk.log), this.redis.scard(kk.dirty)]);
    return l + d;
  }
  async activeBoards() {
    return this.redis.smembers(ACTIVE_BOARDS);
  }
  async deactivate(boardId: string) {
    await this.redis.srem(ACTIVE_BOARDS, boardId);
  }
  async drop(boardId: string) {
    const kk = k(boardId);
    await this.redis.del(
      kk.meta,
      kk.el,
      kk.ver,
      kk.seq,
      kk.log,
      kk.dirty,
      kk.blocked,
      kk.rej,
      kk.load,
      kk.flush,
    );
    await this.redis.srem(ACTIVE_BOARDS, boardId);
  }
}
