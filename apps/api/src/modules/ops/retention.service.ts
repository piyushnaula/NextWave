import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../database/prisma.service';
import { retentionPurged } from '../../metrics/metrics';
import { PolicyService } from '../../policy/policy.service';
import { StorageService } from '../../storage/storage.service';
import { AUTH_GRACE_DAYS, ORPHAN_UPLOAD_HOURS, retentionCutoffs } from './retention.logic';

const DAY_MS = 86_400_000;
/** Rows per DELETE statement: keeps each transaction short so chat sends never wait on a purge. */
const BATCH = 5000;
const FILE_BATCH = 200;

/**
 * Data-keeping rules from the policy (spec §12.3, NFR-7), run by the worker on a schedule and
 * from Admin › System. Every method is idempotent: a re-run after a crash finds less to do.
 * Each org's own policy decides its cutoffs; rows are matched to the org through their section,
 * meeting host or chat members.
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  private async orgCutoffs(now: Date) {
    const orgs = await this.prisma.organization.findMany({ select: { id: true } });
    return Promise.all(
      orgs.map(async (o) => ({
        orgId: o.id,
        cut: retentionCutoffs((await this.policies.get(o.id)).retention, now),
      })),
    );
  }

  /** Deletes chat messages older than `retention.chatMessages`; their files go in the next hourly cleanup. */
  async purgeChat(now = new Date()): Promise<{ messages: number }> {
    let messages = 0;
    for (const { orgId, cut } of await this.orgCutoffs(now)) {
      for (;;) {
        const n = await this.prisma.$executeRaw`
          DELETE FROM messages WHERE id IN (
            SELECT m.id FROM messages m
            WHERE m.created_at < ${cut.chat}
              AND EXISTS (SELECT 1 FROM conversation_members cm JOIN users u ON u.id = cm.user_id
                          WHERE cm.conversation_id = m.conversation_id AND u.org_id = ${orgId}::uuid)
            LIMIT ${BATCH})`;
        messages += n;
        if (n < BATCH) break;
      }
    }
    retentionPurged.inc({ kind: 'chat' }, messages);
    await this.audit.log({
      actorId: null,
      action: 'retention.chat',
      entityType: 'retention',
      summary: `old chat removed: ${messages} messages`,
      after: { messages },
    });
    return { messages };
  }

  /** Deletes boards (elements, history, snapshots) of meetings that ended before `retention.canvasBoards`. */
  async purgeCanvas(now = new Date()): Promise<{ boards: number }> {
    let boards = 0;
    for (const { orgId, cut } of await this.orgCutoffs(now)) {
      for (;;) {
        const rows = await this.prisma.canvasBoard.findMany({
          where: { meeting: { status: 'ENDED', endedAt: { lt: cut.canvas }, host: { orgId } } },
          select: { id: true, snapshotKey: true, snapshots: { select: { storageKey: true } } },
          take: FILE_BATCH,
        });
        if (!rows.length) break;
        const keys = new Set(
          rows
            .flatMap((b) => [b.snapshotKey, ...b.snapshots.map((s) => s.storageKey)])
            .filter((k): k is string => !!k),
        );
        await this.deleteObjects([...keys]);
        boards += (
          await this.prisma.canvasBoard.deleteMany({ where: { id: { in: rows.map((b) => b.id) } } })
        ).count;
        if (rows.length < FILE_BATCH) break;
      }
    }
    retentionPurged.inc({ kind: 'canvas' }, boards);
    await this.audit.log({
      actorId: null,
      action: 'retention.canvas',
      entityType: 'retention',
      summary: `old canvas boards removed: ${boards}`,
      after: { boards },
    });
    return { boards };
  }

  /** Clears moderator mutes and "mute notifications" timers that have run out (lists stay clean). */
  async expireMutes(now = new Date()): Promise<{ posts: number; notifications: number }> {
    const [posts, notifications] = await Promise.all([
      this.prisma.conversationMember.updateMany({
        where: { postMutedUntil: { lte: now } },
        data: { postMutedUntil: null, muteReason: null, mutedById: null },
      }),
      this.prisma.conversationMember.updateMany({
        where: { notifyMutedUntil: { lte: now } },
        data: { notifyMutedUntil: null },
      }),
    ]);
    return { posts: posts.count, notifications: notifications.count };
  }

  /**
   * Hourly housekeeping: uploads never finished, chat files no message uses (never sent, or the
   * message was removed by chat retention), expired sign-in codes and sessions.
   */
  async cleanup(now = new Date()): Promise<{ uploads: number; codes: number; sessions: number }> {
    const before = new Date(now.getTime() - ORPHAN_UPLOAD_HOURS * 3_600_000);
    const uploads = await this.deleteFiles({
      createdAt: { lt: before },
      messages: { none: {} },
      attachments: { none: {} },
      OR: [{ status: 'UPLOADING' }, { purpose: 'CHAT' }],
    });
    const grace = new Date(now.getTime() - AUTH_GRACE_DAYS * DAY_MS);
    const [codes, sessions] = await Promise.all([
      this.prisma.otpChallenge.deleteMany({ where: { expiresAt: { lt: grace } } }),
      // Only expired sessions: a revoked-but-unexpired row still lets refresh-token reuse be detected.
      this.prisma.authSession.deleteMany({ where: { expiresAt: { lt: grace } } }),
    ]);
    retentionPurged.inc({ kind: 'upload' }, uploads);
    return { uploads, codes: codes.count, sessions: sessions.count };
  }

  /** Removes matching media rows and their objects, a batch at a time (object first: a leftover row is harmless, a leftover object is not findable). */
  private async deleteFiles(
    where: NonNullable<Parameters<PrismaService['media']['findMany']>[0]>['where'],
  ): Promise<number> {
    let n = 0;
    for (;;) {
      const rows = await this.prisma.media.findMany({
        where,
        select: { id: true, storageKey: true },
        take: FILE_BATCH,
      });
      if (!rows.length) return n;
      await this.deleteObjects(rows.map((r) => r.storageKey));
      n += (await this.prisma.media.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } }))
        .count;
      if (rows.length < FILE_BATCH) return n;
    }
  }

  private async deleteObjects(keys: string[]) {
    for (const key of keys)
      await this.storage
        .delete(key)
        .catch((e: Error) => this.logger.warn(`could not delete object ${key}: ${e.message}`));
  }
}
