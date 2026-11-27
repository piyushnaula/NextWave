import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  Ev,
  fileKind,
  HandledItem,
  MOD_MUTE_DURATIONS,
  MOD_MUTE_LABEL,
  ModerationAction,
  ModerationReport,
  ModerationStats,
  ModMuteDuration,
  MutedMember,
  REPORT_REASONS,
  ReportReasonValue,
  Rooms,
} from '@nextwave/shared';
import { Prisma, ReportStatus } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatAccessService } from './chat-access.service';
import { firstName, messagePreview } from './chat.logic';
import { MessagesService } from './messages.service';

const DAY = 86_400_000;
const REPORTS_PER_HOUR = 20;
const reasonShort = (r: string) => REPORT_REASONS.find((x) => x.value === r)?.short ?? r.toLowerCase();

/** Context saved with a report so moderators see what was said even if messages change later. */
interface ReportContext {
  conversationTitle: string;
  senderName: string | null;
  body: string | null;
  before: string | null;
  after: string | null;
}

/**
 * Chat moderation. Conversation mods (teachers in section chats, owners of groups) act inside
 * their conversations; admins act everywhere in their org. Every action is audited, mutes and
 * removals leave a visible system line, and reporters are never shown to anyone.
 */
@Injectable()
export class ModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
    private readonly messages: MessagesService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly rate: RateLimitService,
  ) {}

  private async name(id: string) {
    return (await this.prisma.user.findUniqueOrThrow({ where: { id }, select: { name: true } })).name;
  }

  private convTitle(c: { type: string; title: string | null; shortTitle: string | null }) {
    return c.shortTitle ?? c.title ?? (c.type === 'DIRECT' ? 'Direct chat' : 'Group');
  }

  // ── in-conversation actions ──

  async mute(user: AuthUser, conversationId: string, targetId: string, duration: ModMuteDuration, reason: string) {
    const { conv } = await this.access.forModeration(user, conversationId);
    if (conv.type === 'DIRECT') throw AppError.conflict(ErrorCode.CONFLICT, 'There is nobody to moderate in a direct chat.');
    const target = await this.prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: targetId } } });
    if (!target || target.removedAt) throw AppError.notFound('That person is not in this chat.');
    if (target.role !== 'MEMBER' || targetId === user.id) throw AppError.forbidden('Teachers and owners cannot be muted here.');
    const until = new Date(Date.now() + MOD_MUTE_DURATIONS[duration] * 60_000);
    const [actor, targetName] = await Promise.all([this.name(user.id), this.name(targetId)]);
    const sys = await this.prisma.$transaction(async (tx) => {
      await tx.conversationMember.update({
        where: { conversationId_userId: { conversationId, userId: targetId } },
        data: { postMutedUntil: until, muteReason: reason, mutedById: user.id },
      });
      await this.audit.log(
        { actorId: user.id, action: 'chat.mute', entityType: 'user', entityId: targetId, summary: `${targetName} muted for ${MOD_MUTE_LABEL[duration]} in ${this.convTitle(conv)}`, note: reason, after: { conversationId, until } },
        tx,
      );
      return this.messages.postSystem(tx, conversationId, `${actor} muted ${targetName} for ${MOD_MUTE_LABEL[duration]} · ${reason}`);
    });
    await this.messages.broadcast([sys]);
    this.realtime.toUser(targetId, Ev.chatConversation, { conversationId });
    await this.notifications.notify({
      userIds: [targetId],
      category: 'CHAT',
      kind: 'chat_muted',
      title: `You were muted in ${this.convTitle(conv)}`,
      body: `For ${MOD_MUTE_LABEL[duration]} · ${reason}. You can still read messages.`,
      link: `/chat/${conversationId}`,
      badge: { label: 'muted', tone: 'warn' },
    });
    return { until: until.toISOString() };
  }

  async unmute(user: AuthUser, conversationId: string, targetId: string) {
    const { conv } = await this.access.forModeration(user, conversationId);
    const target = await this.prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: targetId } } });
    if (!target || !target.postMutedUntil || target.postMutedUntil <= new Date()) throw AppError.conflict(ErrorCode.CONFLICT, 'That person is not muted.');
    const [actor, targetName] = await Promise.all([this.name(user.id), this.name(targetId)]);
    const sys = await this.prisma.$transaction(async (tx) => {
      await tx.conversationMember.update({ where: { conversationId_userId: { conversationId, userId: targetId } }, data: { postMutedUntil: null, muteReason: null, mutedById: null } });
      await this.audit.log({ actorId: user.id, action: 'chat.unmute', entityType: 'user', entityId: targetId, summary: `${targetName} unmuted in ${this.convTitle(conv)}` }, tx);
      return this.messages.postSystem(tx, conversationId, `${actor} unmuted ${targetName}`);
    });
    await this.messages.broadcast([sys]);
    this.realtime.toUser(targetId, Ev.chatConversation, { conversationId });
    return { ok: true };
  }

  /** Remove someone from a user-made group. Section chats follow the roster, so they cannot be kicked from those. */
  async kick(user: AuthUser, conversationId: string, targetId: string) {
    const { conv } = await this.access.forModeration(user, conversationId);
    if (conv.type !== 'GROUP') throw AppError.conflict(ErrorCode.CONFLICT, 'Section chats follow the roster. Mute the person instead.');
    const target = await this.prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: targetId } } });
    if (!target || target.removedAt) throw AppError.notFound('That person is not in this chat.');
    if (target.role === 'OWNER' || targetId === user.id) throw AppError.forbidden('The group owner cannot be removed.');
    const [actor, targetName] = await Promise.all([this.name(user.id), this.name(targetId)]);
    const sys = await this.prisma.$transaction(async (tx) => {
      await tx.conversationMember.update({ where: { conversationId_userId: { conversationId, userId: targetId } }, data: { removedAt: new Date() } });
      await this.audit.log({ actorId: user.id, action: 'chat.kick', entityType: 'user', entityId: targetId, summary: `${targetName} removed from ${this.convTitle(conv)}` }, tx);
      return this.messages.postSystem(tx, conversationId, `${actor} removed ${targetName} from the group`);
    });
    await this.realtime.removeUserFrom(targetId, Rooms.conversation(conversationId));
    this.realtime.toUser(targetId, Ev.chatConversation, { conversationId });
    await this.messages.broadcast([sys]);
    return { ok: true };
  }

  // ── reports ──

  async report(user: AuthUser, messageId: string, input: { reason: ReportReasonValue; details?: string; hideSender: boolean }) {
    await this.rate.enforce(`chat:report:${user.id}`, REPORTS_PER_HOUR, 3600, 'You have sent a lot of reports. Try again later.');
    const msg = await this.prisma.message.findUnique({ where: { id: messageId }, include: { sender: { select: { name: true } }, conversation: true } });
    if (!msg || msg.type === 'SYSTEM') throw AppError.notFound('Message not found.');
    await this.access.member(user.id, msg.conversationId);
    if (msg.senderId === user.id) throw AppError.badRequest(ErrorCode.VALIDATION, 'You cannot report your own message.');
    const [before, after] = await Promise.all([
      this.prisma.message.findFirst({ where: { conversationId: msg.conversationId, seq: { lt: msg.seq }, deletedAt: null, type: { not: 'SYSTEM' } }, orderBy: { seq: 'desc' }, include: { sender: { select: { name: true } }, media: { select: { fileName: true } } } }),
      this.prisma.message.findFirst({ where: { conversationId: msg.conversationId, seq: { gt: msg.seq }, deletedAt: null, type: { not: 'SYSTEM' } }, orderBy: { seq: 'asc' }, include: { sender: { select: { name: true } }, media: { select: { fileName: true } } } }),
    ]);
    const line = (m: typeof before) => (m ? `${firstName(m.sender?.name ?? '')}: ${messagePreview({ type: m.type, body: m.body, removed: false, fileName: m.media?.fileName })}` : null);
    const context: ReportContext = {
      conversationTitle: this.convTitle(msg.conversation),
      senderName: msg.sender?.name ?? null,
      body: msg.body,
      before: line(before),
      after: line(after),
    };
    const created = await this.prisma.messageReport.createMany({
      data: [{ messageId, reporterId: user.id, reason: input.reason, details: input.details ?? null, context: context as unknown as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });
    if (input.hideSender && msg.senderId) await this.prisma.userBlock.createMany({ data: [{ userId: user.id, blockedUserId: msg.senderId }], skipDuplicates: true });
    if (created.count) {
      // Conversation mods are told (inbox); admins see the queue badge. The reporter stays anonymous.
      const mods = await this.prisma.conversationMember.findMany({ where: { conversationId: msg.conversationId, removedAt: null, role: { in: ['MOD', 'OWNER'] }, userId: { not: msg.senderId ?? undefined } }, select: { userId: true } });
      if (mods.length)
        await this.notifications.notify({
          userIds: mods.map((m) => m.userId),
          category: 'CHAT',
          kind: 'chat_report',
          title: `Message reported in ${context.conversationTitle}`,
          body: `${context.senderName ?? 'Someone'} · ${reasonShort(input.reason)}`,
          link: `/chat/${msg.conversationId}`,
          badge: { label: 'report', tone: 'bad' },
          pref: 'reportedMessage',
        });
      this.realtime.toRoom(Rooms.admins(), Ev.badgesUpdate, {});
    }
    return { ok: true, duplicate: created.count === 0 };
  }

  /** Conversations whose reports this user handles: all (admin, same org) or the ones they moderate. */
  private async scopeWhere(user: AuthUser): Promise<Prisma.MessageWhereInput> {
    if (user.role === 'ADMIN') return { conversation: { members: { some: { user: { orgId: user.orgId } } } } };
    return { conversation: { members: { some: { userId: user.id, removedAt: null, role: { in: ['MOD', 'OWNER'] } } } } };
  }

  async openReportCount(user: AuthUser) {
    const where = await this.scopeWhere(user);
    return this.prisma.message.count({ where: { ...where, reports: { some: { status: 'OPEN' } } } });
  }

  async queue(user: AuthUser): Promise<ModerationReport[]> {
    const where = await this.scopeWhere(user);
    const msgs = await this.prisma.message.findMany({
      where: { ...where, reports: { some: { status: 'OPEN' } } },
      include: {
        conversation: { select: { id: true, type: true, title: true, shortTitle: true } },
        sender: { select: { id: true, name: true, enrollmentId: true } },
        media: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true, status: true } },
        reports: { where: { status: 'OPEN' }, select: { reason: true, createdAt: true, context: true } },
      },
    });
    const out: ModerationReport[] = [];
    for (const m of msgs) {
      const reasons = new Map<string, number>();
      for (const r of m.reports) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
      const reason = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0]![0] as ReportReasonValue;
      const ctx = (m.reports[0]?.context ?? {}) as Partial<ReportContext>;
      out.push({
        messageId: m.id,
        conversation: { id: m.conversation.id, title: this.convTitle(m.conversation), type: m.conversation.type },
        count: m.reports.length,
        reason,
        latestAt: new Date(Math.max(...m.reports.map((r) => r.createdAt.getTime()))).toISOString(),
        sender: m.sender,
        body: m.deletedAt ? null : m.body,
        media: m.media && !m.deletedAt ? { id: m.media.id, fileName: m.media.fileName, mimeType: m.media.mimeType, sizeBytes: m.media.sizeBytes, kind: fileKind(m.media.fileName) } : null,
        removed: !!m.deletedAt,
        before: ctx.before ?? null,
        after: ctx.after ?? null,
        history: m.sender ? await this.senderHistory(m.sender.id, m.id, m.conversationId) : [],
        canKick: m.conversation.type === 'GROUP',
      });
    }
    return out.sort((a, b) => b.count - a.count || b.latestAt.localeCompare(a.latestAt));
  }

  /** "2 earlier reports / Muted once (18 Oct) / Shared-phone flag this week / Joined group 3 Sep". */
  private async senderHistory(senderId: string, messageId: string, conversationId: string): Promise<string[]> {
    const fmt = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
    const [earlier, mutes, shared, membership] = await Promise.all([
      this.prisma.messageReport.count({ where: { message: { senderId, id: { not: messageId } } } }),
      this.prisma.auditLog.findMany({ where: { action: 'chat.mute', entityId: senderId }, select: { at: true }, orderBy: { at: 'desc' } }),
      this.prisma.attendanceRecord.count({ where: { studentId: senderId, reasonCodes: { has: 'SHARED_DEVICE' }, session: { opensAt: { gte: new Date(Date.now() - 7 * DAY) } } } }),
      this.prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: senderId } }, select: { joinedAt: true } }),
    ]);
    const lines = [earlier ? `${earlier} earlier report${earlier === 1 ? '' : 's'}` : 'No earlier reports'];
    if (mutes.length) lines.push(`Muted ${mutes.length === 1 ? 'once' : `${mutes.length} times`} (${fmt(mutes[0]!.at)})`);
    if (shared) lines.push('Shared-phone flag this week');
    if (membership) lines.push(`Joined group ${fmt(membership.joinedAt)}`);
    return lines;
  }

  /** One decision closes every open report on the message. */
  async act(user: AuthUser, messageId: string, action: ModerationAction) {
    const msg = await this.prisma.message.findUnique({ where: { id: messageId }, include: { conversation: true, sender: { select: { name: true } } } });
    if (!msg) throw AppError.notFound('Report not found.');
    await this.access.forModeration(user, msg.conversationId);
    const open = await this.prisma.messageReport.findMany({ where: { messageId, status: 'OPEN' }, select: { reason: true } });
    if (!open.length) throw AppError.conflict(ErrorCode.CONFLICT, 'These reports were already handled.');
    const reason = reasonShort(open[0]!.reason);
    const status: ReportStatus = { remove: 'REMOVED', mute: 'MUTED', kick: 'KICKED', dismiss: 'DISMISSED' }[action.action] as ReportStatus;
    const label = { remove: 'removed', mute: 'muted', kick: 'removed from group', dismiss: 'dismissed' }[action.action];
    const group = this.convTitle(msg.conversation);

    // Fail early on actions that cannot apply, before any report is closed.
    if (action.action === 'kick' && msg.conversation.type !== 'GROUP') throw AppError.conflict(ErrorCode.CONFLICT, 'Section chats follow the roster. Mute the person instead.');
    if ((action.action === 'mute' || action.action === 'kick') && !msg.senderId) throw AppError.conflict(ErrorCode.CONFLICT, 'This message has no sender to act on.');

    // Claim the reports atomically so two moderators clicking at once cannot both act.
    const claimed = await this.prisma.$transaction(async (tx) => {
      const n = await tx.messageReport.updateMany({ where: { messageId, status: 'OPEN' }, data: { status, handledBy: user.id, handledAt: new Date() } });
      if (n.count === 0) return 0;
      if (action.action === 'remove') await tx.message.updateMany({ where: { id: messageId, deletedAt: null }, data: { deletedAt: new Date(), removedById: user.id } });
      // Mute and kick write their own chat.mute / chat.kick audit rows below; one row per action.
      if (action.action === 'remove' || action.action === 'dismiss')
        await this.audit.log(
        { actorId: user.id, action: `moderation.${action.action}`, entityType: 'message', entityId: messageId, summary: `${label} · ${msg.sender?.name ?? 'Unknown'} · ${group}`, note: reason },
        tx,
      );
      return n.count;
    });
    if (!claimed) throw AppError.conflict(ErrorCode.CONFLICT, 'These reports were already handled.');

    try {
      if (action.action === 'mute') await this.mute(user, msg.conversationId, msg.senderId!, action.duration, reason);
      if (action.action === 'kick') await this.kick(user, msg.conversationId, msg.senderId!);
    } catch (err) {
      // The follow-up was refused (e.g. the sender is a teacher): reopen the reports.
      await this.prisma.messageReport.updateMany({ where: { messageId, status, handledBy: user.id }, data: { status: 'OPEN', handledBy: null, handledAt: null } });
      throw err;
    }
    if (action.action === 'remove') this.realtime.toRoom(Rooms.conversation(msg.conversationId), Ev.chatRemoved, { conversationId: msg.conversationId, messageId });
    this.realtime.toRoom(Rooms.admins(), Ev.badgesUpdate, {});
    return { ok: true, resolved: claimed };
  }

  async mutedMembers(user: AuthUser): Promise<MutedMember[]> {
    const now = new Date();
    const scope =
      user.role === 'ADMIN'
        ? { conversation: { members: { some: { user: { orgId: user.orgId } } } } }
        : { conversation: { members: { some: { userId: user.id, removedAt: null, role: { in: ['MOD' as const, 'OWNER' as const] } } } } };
    const rows = await this.prisma.conversationMember.findMany({
      where: { ...scope, removedAt: null, postMutedUntil: { gt: now } },
      include: { user: { select: { id: true, name: true } }, conversation: { select: { id: true, type: true, title: true, shortTitle: true } } },
      orderBy: { postMutedUntil: 'asc' },
    });
    const byIds = [...new Set(rows.map((r) => r.mutedById).filter((x): x is string => !!x))];
    const by = new Map((await this.prisma.user.findMany({ where: { id: { in: byIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      conversation: { id: r.conversation.id, title: this.convTitle(r.conversation) },
      user: r.user,
      by: r.mutedById ? (by.get(r.mutedById) ?? null) : null,
      reason: r.muteReason,
      until: r.postMutedUntil!.toISOString(),
    }));
  }

  async handled(user: AuthUser): Promise<HandledItem[]> {
    const since = new Date(Date.now() - 30 * DAY);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        at: { gte: since },
        OR: [{ action: { startsWith: 'moderation.' } }, { action: { in: ['chat.mute', 'chat.unmute', 'chat.kick'] } }],
        ...(user.role === 'ADMIN' ? { actor: { orgId: user.orgId } } : { actorId: user.id }),
      },
      orderBy: { at: 'desc' },
      take: 50,
      select: { id: true, action: true, summary: true, at: true },
    });
    return rows.map((r) => ({ id: r.id, action: r.action, summary: r.summary ?? '', at: r.at.toISOString() }));
  }

  async stats(user: AuthUser): Promise<ModerationStats> {
    const since = new Date(Date.now() - 30 * DAY);
    const scope = await this.scopeWhere(user);
    const [openReports, muted, removed30d, blockedUploads30d] = await Promise.all([
      this.openReportCount(user),
      this.mutedMembers(user),
      this.prisma.message.count({ where: { ...scope, deletedAt: { gte: since }, removedById: { not: null } } }),
      user.role === 'ADMIN' ? this.prisma.media.count({ where: { status: 'BLOCKED', createdAt: { gte: since }, purpose: 'CHAT' } }) : Promise.resolve(0),
    ]);
    return { openReports, mutedNow: muted.length, mutedGroups: new Set(muted.map((m) => m.conversation.id)).size, removed30d, blockedUploads30d };
  }
}
