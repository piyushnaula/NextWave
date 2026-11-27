import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { DEFAULT_POLICY, Policy, policySchema } from '@nextwave/shared';
import Redis from 'ioredis';
import { PrismaService, Tx } from '../database/prisma.service';
import { REDIS } from '../redis/redis.module';

const CACHE_TTL_MS = 10_000;
const VERSION_KEY = 'policy:version';

/**
 * Active policy = highest `policy_versions.version` for the org, merged over defaults.
 * Cached per process for 10 s; a Redis version counter lets other instances notice a save
 * immediately instead of waiting for the TTL.
 */
@Injectable()
export class PolicyService {
  private cache = new Map<string, { policy: Policy; version: number; at: number; seen: string | null }>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async get(orgId: string): Promise<Policy> {
    return (await this.getWithVersion(orgId)).policy;
  }

  async getWithVersion(orgId: string): Promise<{ policy: Policy; version: number }> {
    const seen = await this.redis.get(`${VERSION_KEY}:${orgId}`);
    const hit = this.cache.get(orgId);
    if (hit && hit.seen === seen && Date.now() - hit.at < CACHE_TTL_MS) return hit;
    const row = await this.prisma.policyVersion.findFirst({ where: { orgId }, orderBy: { version: 'desc' } });
    const policy = row ? PolicyService.merge(row.data) : DEFAULT_POLICY;
    const entry = { policy, version: row?.version ?? 0, at: Date.now(), seen };
    this.cache.set(orgId, entry);
    return entry;
  }

  /** Saves a new version (caller writes the audit row in the same transaction). */
  async save(tx: Tx, orgId: string, data: Policy, actorId: string): Promise<number> {
    const parsed = policySchema.parse(data);
    const last = await tx.policyVersion.findFirst({ where: { orgId }, orderBy: { version: 'desc' }, select: { version: true } });
    const version = (last?.version ?? 0) + 1;
    await tx.policyVersion.create({ data: { orgId, version, data: parsed, createdBy: actorId } });
    return version;
  }

  async invalidate(orgId: string) {
    this.cache.delete(orgId);
    await this.redis.incr(`${VERSION_KEY}:${orgId}`);
  }

  /** Deep-merge stored data over defaults so new policy keys get defaults without a migration. */
  static merge(stored: unknown): Policy {
    const s = (stored ?? {}) as Record<string, Record<string, unknown>>;
    const merged: Record<string, unknown> = {};
    for (const [k, def] of Object.entries(DEFAULT_POLICY)) {
      merged[k] = typeof def === 'object' && !Array.isArray(def) ? { ...def, ...(s[k] ?? {}) } : (s[k] ?? def);
    }
    const parsed = policySchema.safeParse(merged);
    return parsed.success ? parsed.data : DEFAULT_POLICY;
  }
}

@Global()
@Module({ providers: [PolicyService], exports: [PolicyService] })
export class PolicyModule {}
