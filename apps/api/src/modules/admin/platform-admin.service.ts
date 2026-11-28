import { Injectable } from '@nestjs/common';
import { AUDIT_ACTION_GROUPS, auditQuerySchema, parseUniversityEmail, Policy } from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../../audit/audit.service';
import { decodeKeysetCursor, toCsv } from '../../common/csv';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../database/prisma.service';
import { FEATURE_KEYS, FeatureFlagsService, FeatureKey } from '../../policy/feature-flags.service';
import { PolicyService } from '../../policy/policy.service';

/** Shallow per-section diff for the policy audit entry ("attendance.lowWarningPct 75 → 80"). */
function diffPolicy(before: Policy, after: Policy): string[] {
  const out: string[] = [];
  for (const section of Object.keys(after) as (keyof Policy)[]) {
    const a = after[section] as Record<string, unknown>;
    const b = before[section] as Record<string, unknown>;
    for (const k of Object.keys(a)) {
      if (JSON.stringify(a[k]) !== JSON.stringify(b?.[k])) out.push(`${section}.${k} ${JSON.stringify(b?.[k])} → ${JSON.stringify(a[k])}`);
    }
  }
  return out;
}

@Injectable()
export class PlatformAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
    private readonly flags: FeatureFlagsService,
    private readonly audit: AuditService,
  ) {}

  // ── policies ──

  async getPolicy(orgId: string) {
    const { policy, version } = await this.policies.getWithVersion(orgId);
    const last = await this.prisma.policyVersion.findFirst({ where: { orgId }, orderBy: { version: 'desc' }, select: { createdAt: true, createdBy: true } });
    return { policy, version, savedAt: last?.createdAt ?? null };
  }

  async savePolicy(actor: AuthUser, data: Policy) {
    const before = await this.policies.get(actor.orgId);
    const changes = diffPolicy(before, data);
    if (!changes.length) return this.getPolicy(actor.orgId);
    await this.prisma.$transaction(async (tx) => {
      const version = await this.policies.save(tx, actor.orgId, data, actor.id);
      await this.audit.log(
        { actorId: actor.id, action: 'policy.update', entityType: 'policy', entityId: String(version), summary: changes.slice(0, 3).join('; ') + (changes.length > 3 ? ` (+${changes.length - 3} more)` : ''), after: { changes } },
        tx,
      );
    });
    await this.policies.invalidate(actor.orgId);
    return this.getPolicy(actor.orgId);
  }

  async testEmail(orgId: string, email: string) {
    const p = await this.policies.get(orgId);
    const r = parseUniversityEmail(email, { domain: p.auth.allowedDomain, studentPattern: p.auth.studentEmailPattern, staffPattern: p.auth.staffEmailPattern });
    return { kind: r.kind, enrollmentId: r.enrollmentId, domainOk: r.domainOk };
  }

  // ── feature flags ──

  async getFlags() {
    const rows = await this.prisma.featureFlag.findMany();
    return FEATURE_KEYS.map((k) => {
      const r = rows.find((x) => x.key === k);
      return { key: k, enabled: r?.enabled ?? true, updatedAt: r?.updatedAt ?? null };
    });
  }

  async setFlags(actor: AuthUser, patch: Partial<Record<FeatureKey, boolean>>) {
    const current = await this.flags.all();
    await this.prisma.$transaction(async (tx) => {
      for (const [key, enabled] of Object.entries(patch) as [FeatureKey, boolean][]) {
        if (current[key] === enabled) continue;
        await tx.featureFlag.upsert({ where: { key }, create: { key, enabled, updatedBy: actor.id }, update: { enabled, updatedBy: actor.id } });
        await this.audit.log({ actorId: actor.id, action: 'flag.toggle', entityType: 'feature_flag', entityId: key, summary: `${key} ${enabled ? 'on' : 'off'}` }, tx);
      }
    });
    this.flags.invalidate();
    return this.getFlags();
  }

  // ── audit log ──

  private auditWhere(q: z.infer<typeof auditQuerySchema>): Prisma.AuditLogWhereInput {
    const since =
      q.range === 'today' ? startOfToday() : q.range === '7d' ? new Date(Date.now() - 7 * 86_400_000) : q.range === '30d' ? new Date(Date.now() - 30 * 86_400_000) : undefined;
    return {
      ...(since ? { at: { gte: since } } : {}),
      ...(q.action !== 'all' ? { action: { in: [...AUDIT_ACTION_GROUPS[q.action]] } } : {}),
      ...(q.q
        ? {
            OR: [
              { summary: { contains: q.q, mode: 'insensitive' } },
              { note: { contains: q.q, mode: 'insensitive' } },
              { entityId: q.q },
              { actor: { email: { contains: q.q.toLowerCase() } } },
            ],
          }
        : {}),
    };
  }

  async auditList(q: z.infer<typeof auditQuerySchema>) {
    const cursor = q.cursor ? decodeKeysetCursor(q.cursor) : null;
    const where = this.auditWhere(q);
    const rows = await this.prisma.auditLog.findMany({
      where: cursor ? { AND: [where, { OR: [{ at: { lt: cursor.at } }, { at: cursor.at, id: { lt: cursor.id } }] }] } : where,
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      include: { actor: { select: { email: true, name: true } } },
    });
    const page = rows.slice(0, q.limit);
    return {
      items: page.map((r) => ({
        id: r.id,
        at: r.at,
        action: r.action,
        summary: r.summary ?? r.action,
        note: r.note,
        actor: r.actor ? r.actor.email.split('@')[0] : 'system',
        entityType: r.entityType,
        entityId: r.entityId,
      })),
      nextCursor: rows.length > q.limit ? Buffer.from(JSON.stringify({ at: page.at(-1)!.at.toISOString(), id: page.at(-1)!.id })).toString('base64url') : null,
    };
  }

  async auditCsv(q: z.infer<typeof auditQuerySchema>): Promise<string> {
    const rows = await this.prisma.auditLog.findMany({ where: this.auditWhere(q), orderBy: { at: 'desc' }, take: 50_000, include: { actor: { select: { email: true } } } });
    // toCsv escapes cells that start with = + - @ so a name or note cannot run as a spreadsheet formula.
    return toCsv(
      ['at', 'action', 'summary', 'reason', 'actor', 'entity_type', 'entity_id'],
      rows.map((r) => [r.at.toISOString(), r.action, r.summary ?? '', r.note ?? '', r.actor?.email ?? 'system', r.entityType, r.entityId ?? '']),
    );
  }

  /** "Data keeping" card: retention from policy + backup info written by infra/scripts/backup. */
  async dataKeeping(orgId: string) {
    const p = await this.policies.get(orgId);
    const [backup, restore] = await Promise.all([
      this.prisma.backupRun.findFirst({ where: { kind: 'BACKUP', status: 'ok' }, orderBy: { startedAt: 'desc' } }),
      this.prisma.backupRun.findFirst({ where: { kind: 'RESTORE_TEST', status: 'ok' }, orderBy: { startedAt: 'desc' } }),
    ]);
    return {
      chatMessages: p.retention.chatMessages,
      canvasBoards: p.retention.canvasBoards,
      lastBackupAt: backup?.startedAt ?? null,
      lastRestoreTestAt: restore?.startedAt ?? null,
    };
  }
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
