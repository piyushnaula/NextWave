import { Injectable } from '@nestjs/common';
import {
  ConversationDetail,
  ConversationSummary,
  ConversationTab,
  CreateConversationInput,
  ErrorCode,
  Ev,
  fileKind,
  PersonResult,
  Rooms,
} from '@nextwave/shared';
import { ConversationType, Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { PrismaService } from '../../database/prisma.service';
import { PresenceService } from '../../realtime/presence.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { ChatAccessService } from './chat-access.service';
import { conversationInitials, directKey, initials, messagePreview, notifyMuteUntil } from './chat.logic';
import { MessagesService, RECEIPT_MEMBER_LIMIT } from './messages.service';

const TAB_TYPES: Record<ConversationTab, ConversationType[]> = {
  all: ['DIRECT', 'GROUP', 'SECTION', 'BROADCAST'],
  direct: ['DIRECT'],
  groups: ['GROUP'],
  sections: ['SECTION', 'BROADCAST'],
};
const MEDIA_RECENT = 6;
const PEOPLE_LIMIT = 20;
const GROUPS_PER_HOUR = 10;
const DMS_PER_HOUR = 60;

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
    private readonly messages: MessagesService,
    private readonly presence: PresenceService,
    private readonly realtime: RealtimeService,
    private readonly rate: RateLimitService,
  ) {}

  /** My conversations, newest activity first, with unread counts and last-message previews. */
  async list(user: AuthUser, q: { type: ConversationTab; q?: string; id?: string }): Promise<ConversationSummary[]> {
    const rows = await this.prisma.conversationMember.findMany({
      where: { userId: user.id, removedAt: null, ...(q.id ? { conversationId: q.id } : {}), conversation: { type: { in: TAB_TYPES[q.type] } } },
      include: {
        conversation: {
          include: {
            members: {
              where: { removedAt: null, userId: { not: user.id } },
              take: 1,
              select: { userId: true, lastReadSeq: true, user: { select: { name: true } } },
            },
          },
        },
      },
    });
    // DIRECT: only the other person is fetched (take 1 above), which is exactly the peer.
    const lastKeys = rows.filter((r) => r.conversation.lastSeq > 0n).map((r) => ({ conversationId: r.conversationId, seq: r.conversation.lastSeq }));
    const lasts = lastKeys.length
      ? await this.prisma.message.findMany({
          where: { OR: lastKeys },
          select: { conversationId: true, seq: true, type: true, body: true, deletedAt: true, senderId: true, sender: { select: { name: true } }, media: { select: { fileName: true } } },
        })
      : [];
    const lastBy = new Map(lasts.map((m) => [m.conversationId, m]));
    const peers = rows.filter((r) => r.conversation.type === 'DIRECT').map((r) => r.conversation.members[0]?.userId).filter((x): x is string => !!x);
    const online = await this.presence.isOnline(peers);

    const term = q.q?.toLowerCase();
    return rows
      .map((r): ConversationSummary => {
        const c = r.conversation;
        const peer = c.type === 'DIRECT' ? c.members[0] : undefined;
        const title = c.type === 'DIRECT' ? (peer?.user.name ?? 'Former member') : (c.shortTitle ?? c.title ?? 'Group');
        const last = lastBy.get(r.conversationId);
        return {
          id: c.id,
          type: c.type as ConversationSummary['type'],
          title,
          initials: c.type === 'DIRECT' ? initials(title) : conversationInitials(c.type, title),
          readOnly: c.readOnly,
          canPost: !c.readOnly || r.role !== 'MEMBER',
          unread: Math.max(0, Number(c.lastSeq - r.lastReadSeq)),
          lastSeq: Number(c.lastSeq),
          lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
          last: last
            ? {
                senderName: last.sender?.name ?? null,
                mine: last.senderId === user.id,
                preview: messagePreview({ type: last.type, body: last.body, removed: !!last.deletedAt, fileName: last.media?.fileName }),
                seq: Number(last.seq),
              }
            : null,
          peer: peer ? { id: peer.userId, online: !!online[peer.userId], readMyLast: !!last && last.senderId === user.id && peer.lastReadSeq >= last.seq } : null,
          mutedUntil: r.notifyMutedUntil && r.notifyMutedUntil > new Date() ? r.notifyMutedUntil.toISOString() : null,
        };
      })
      .filter((c) => !term || c.title.toLowerCase().includes(term))
      .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '') || a.title.localeCompare(b.title));
  }

  async detail(user: AuthUser, id: string): Promise<ConversationDetail> {
    const me = await this.access.member(user.id, id);
    const c = me.conversation;
    const memberCount = await this.prisma.conversationMember.count({ where: { conversationId: id, removedAt: null } });
    const small = memberCount <= RECEIPT_MEMBER_LIMIT;
    const members = small
      ? await this.prisma.conversationMember.findMany({
          where: { conversationId: id, removedAt: null },
          select: { userId: true, role: true, lastReadSeq: true, lastDeliveredSeq: true, postMutedUntil: true, user: { select: { name: true } } },
          orderBy: { user: { name: 'asc' } },
        })
      : [];
    const mods = small
      ? members.filter((m) => m.role !== 'MEMBER')
      : await this.prisma.conversationMember.findMany({
          where: { conversationId: id, removedAt: null, role: { in: ['MOD', 'OWNER'] } },
          select: { userId: true, role: true, lastReadSeq: true, lastDeliveredSeq: true, postMutedUntil: true, user: { select: { name: true } } },
        });
    const online = await this.presence.isOnline(small ? members.map((m) => m.userId) : mods.map((m) => m.userId));
    const [summary] = await this.list(user, { type: 'all', id });
    const now = new Date();
    return {
      ...(summary as ConversationSummary),
      about: c.about,
      myRole: me.role,
      canModerate: this.access.canModerate(user, me.role),
      postMutedUntil: me.postMutedUntil && me.postMutedUntil > now ? me.postMutedUntil.toISOString() : null,
      memberCount,
      onlineCount: small ? Object.values(online).filter(Boolean).length : 0,
      members: small
        ? members.map((m) => ({
            id: m.userId,
            name: m.user.name,
            role: m.role,
            lastReadSeq: Number(m.lastReadSeq),
            lastDeliveredSeq: Number(m.lastDeliveredSeq),
            online: !!online[m.userId],
            postMutedUntil: m.postMutedUntil && m.postMutedUntil > now ? m.postMutedUntil.toISOString() : null,
          }))
        : null,
      moderators: mods.map((m) => ({ id: m.userId, name: m.user.name })),
      media: await this.mediaIndex(id),
    };
  }

  /** "12 files · 34 images" plus the latest few, for the details column. */
  private async mediaIndex(conversationId: string) {
    const rows = await this.prisma.message.findMany({
      where: { conversationId, deletedAt: null, mediaId: { not: null }, media: { status: 'READY' } },
      select: { type: true, media: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true } } },
      orderBy: { seq: 'desc' },
    });
    const images = rows.filter((r) => r.type === 'IMAGE').length;
    return {
      files: rows.length - images,
      images,
      recent: rows.slice(0, MEDIA_RECENT).map((r) => ({ ...r.media!, kind: fileKind(r.media!.fileName) })),
    };
  }

  private async assertPeople(user: AuthUser, ids: string[]) {
    const unique = [...new Set(ids)].filter((id) => id !== user.id);
    const ok = await this.prisma.user.count({ where: { id: { in: unique }, orgId: user.orgId, status: 'ACTIVE' } });
    if (ok !== unique.length) throw AppError.badRequest(ErrorCode.VALIDATION, 'Someone you picked is not an active GEHU member.');
    return unique;
  }

  async create(user: AuthUser, input: CreateConversationInput): Promise<{ id: string; created: boolean }> {
    // Stops someone mass-adding people to new groups or opening hundreds of DMs.
    if (input.type === 'GROUP') await this.rate.enforce(`chat:group:${user.id}`, GROUPS_PER_HOUR, 3600, 'You have created many groups in the last hour. Try again later.');
    else await this.rate.enforce(`chat:dm:${user.id}`, DMS_PER_HOUR, 3600, 'You have started many chats in the last hour. Try again later.');
    if (input.type === 'DIRECT') {
      if (input.userId === user.id) throw AppError.badRequest(ErrorCode.VALIDATION, 'Pick someone else to chat with.');
      await this.assertPeople(user, [input.userId]);
      const key = directKey(user.id, input.userId);
      const existing = await this.prisma.conversation.findUnique({ where: { directKey: key }, select: { id: true } });
      if (existing) return { id: existing.id, created: false };
      try {
        const c = await this.prisma.conversation.create({
          data: { type: 'DIRECT', directKey: key, createdById: user.id, members: { createMany: { data: [{ userId: user.id }, { userId: input.userId }] } } },
        });
        await this.joinRooms(c.id, [user.id, input.userId]);
        return { id: c.id, created: true };
      } catch (err) {
        // Both people opened the chat at the same moment: the unique key picks one row.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          const c = await this.prisma.conversation.findUniqueOrThrow({ where: { directKey: key }, select: { id: true } });
          return { id: c.id, created: false };
        }
        throw err;
      }
    }
    const others = await this.assertPeople(user, input.memberIds);
    if (!others.length) throw AppError.badRequest(ErrorCode.VALIDATION, 'Pick at least one person.');
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } });
    const { id, sys } = await this.prisma.$transaction(async (tx) => {
      const c = await tx.conversation.create({
        data: {
          type: 'GROUP',
          title: input.title,
          shortTitle: input.title,
          createdById: user.id,
          members: { createMany: { data: [{ userId: user.id, role: 'OWNER' as const }, ...others.map((userId) => ({ userId }))] } },
        },
      });
      const sys = await this.messages.postSystem(tx, c.id, `${me.name} created the group`);
      return { id: c.id, sys };
    });
    await this.joinRooms(id, [user.id, ...others]);
    await this.messages.broadcast([sys]);
    return { id, created: true };
  }

  private async joinRooms(conversationId: string, userIds: string[]) {
    for (const u of userIds) await this.realtime.joinUserTo(u, Rooms.conversation(conversationId));
    this.realtime.toUser(userIds, Ev.chatConversation, { conversationId });
  }

  /** Group owners/mods add people. Section and broadcast membership comes from the roster. */
  async addMembers(user: AuthUser, id: string, userIds: string[]) {
    const me = await this.access.member(user.id, id);
    if (me.conversation.type !== 'GROUP') throw AppError.conflict(ErrorCode.CONFLICT, 'Members of this chat come from the roster.');
    if (!this.access.canModerate(user, me.role)) throw AppError.forbidden('Only the group owner can add people.');
    const asked = await this.assertPeople(user, userIds);
    // People already in the group are left exactly as they are: the upsert below used to reset
    // their role to MEMBER (demoting the owner) and counted them twice against the limit.
    const active = await this.prisma.conversationMember.findMany({ where: { conversationId: id, removedAt: null, userId: { in: asked } }, select: { userId: true } });
    const already = new Set(active.map((x) => x.userId));
    const ids = asked.filter((x) => !already.has(x));
    if (!ids.length) throw AppError.conflict(ErrorCode.CONFLICT, 'Everyone you picked is already in this group.');
    const count = await this.prisma.conversationMember.count({ where: { conversationId: id, removedAt: null } });
    if (count + ids.length > 256) throw AppError.unprocessable(ErrorCode.VALIDATION, 'A group can have at most 256 members.');
    const actor = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } });
    const names = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { name: true } });
    const sys = await this.prisma.$transaction(async (tx) => {
      for (const userId of ids)
        await tx.conversationMember.upsert({
          where: { conversationId_userId: { conversationId: id, userId } },
          create: { conversationId: id, userId, lastReadSeq: me.conversation.lastSeq, lastDeliveredSeq: me.conversation.lastSeq },
          update: { removedAt: null, role: 'MEMBER' },
        });
      return this.messages.postSystem(tx, id, `${actor.name} added ${names.map((n) => n.name).join(', ')}`);
    });
    await this.joinRooms(id, ids);
    await this.messages.broadcast([sys]);
    return { added: ids.length };
  }

  /** Leave a group yourself (owners hand over first is not modelled: the group simply keeps its mods). */
  async leave(user: AuthUser, id: string) {
    const me = await this.access.member(user.id, id);
    if (me.conversation.type !== 'GROUP') throw AppError.conflict(ErrorCode.CONFLICT, 'You cannot leave a section or direct chat.');
    const actor = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } });
    const sys = await this.prisma.$transaction(async (tx) => {
      await tx.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId: user.id } }, data: { removedAt: new Date() } });
      return this.messages.postSystem(tx, id, `${actor.name} left the group`);
    });
    await this.realtime.removeUserFrom(user.id, Rooms.conversation(id));
    this.realtime.toUser(user.id, Ev.chatConversation, { conversationId: id });
    await this.messages.broadcast([sys]);
    return { ok: true };
  }

  async muteNotifications(user: AuthUser, id: string, duration: '1h' | '8h' | '1w' | 'forever' | 'off') {
    await this.access.member(user.id, id);
    const until = notifyMuteUntil(duration);
    await this.prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId: user.id } }, data: { notifyMutedUntil: until } });
    return { mutedUntil: until?.toISOString() ?? null };
  }

  // ── people ──

  /** Directory search for "New chat": active members of my university by name, email or enrollment ID. */
  async searchPeople(user: AuthUser, q: string): Promise<PersonResult[]> {
    const rows = await this.prisma.user.findMany({
      where: {
        orgId: user.orgId,
        status: 'ACTIVE',
        id: { not: user.id },
        OR: [{ name: { contains: q, mode: 'insensitive' } }, { enrollmentId: { startsWith: q } }, { email: { startsWith: q.toLowerCase() } }],
      },
      select: { id: true, name: true, role: true, enrollmentId: true, department: true },
      orderBy: { name: 'asc' },
      take: PEOPLE_LIMIT,
    });
    const sections = await this.prisma.unitMember.findMany({
      where: { userId: { in: rows.filter((r) => r.role === 'STUDENT').map((r) => r.id) }, memberRole: 'STUDENT', unit: { type: 'SECTION' } },
      select: { userId: true, unit: { select: { shortName: true, parent: { select: { shortName: true } } } } },
    });
    const secBy = new Map(sections.map((s) => [s.userId, `${s.unit.parent?.shortName ?? ''} ${s.unit.shortName}`.trim()]));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role,
      meta: r.role === 'STUDENT' ? [r.enrollmentId, secBy.get(r.id)].filter(Boolean).join(' · ') : `${r.role.toLowerCase()}${r.department ? ` · ${r.department}` : ''}`,
    }));
  }

  async block(user: AuthUser, targetId: string) {
    if (targetId === user.id) throw AppError.badRequest(ErrorCode.VALIDATION, 'You cannot hide yourself.');
    const t = await this.prisma.user.count({ where: { id: targetId, orgId: user.orgId } });
    if (!t) throw AppError.notFound('Person not found.');
    await this.prisma.userBlock.createMany({ data: [{ userId: user.id, blockedUserId: targetId }], skipDuplicates: true });
    return { ok: true };
  }

  async unblock(user: AuthUser, targetId: string) {
    await this.prisma.userBlock.deleteMany({ where: { userId: user.id, blockedUserId: targetId } });
    return { ok: true };
  }

  async blockedList(user: AuthUser) {
    const rows = await this.prisma.userBlock.findMany({ where: { userId: user.id }, select: { blockedUserId: true } });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.blockedUserId) } }, select: { id: true, name: true } });
    return users;
  }
}
