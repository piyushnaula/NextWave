import { Injectable } from '@nestjs/common';
import { ChatMessage, fileKind } from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService, Tx } from '../../database/prisma.service';

export const messageInclude = {
  sender: { select: { id: true, name: true } },
  media: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true, status: true } },
  replyTo: { select: { id: true, body: true, deletedAt: true, sender: { select: { name: true } } } },
} satisfies Prisma.MessageInclude;

export type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

/** API shape of a message. Moderator-removed messages keep their place but lose their content. */
export function toChatMessage(m: MessageRow): ChatMessage {
  const removed = !!m.deletedAt;
  return {
    id: m.id,
    conversationId: m.conversationId,
    seq: Number(m.seq),
    clientMsgId: m.clientMsgId,
    type: m.type,
    sender: m.sender ? { id: m.sender.id, name: m.sender.name } : null,
    body: removed ? null : m.body,
    media:
      !removed && m.media && m.media.status === 'READY'
        ? { id: m.media.id, fileName: m.media.fileName, mimeType: m.media.mimeType, sizeBytes: m.media.sizeBytes, kind: fileKind(m.media.fileName) }
        : null,
    replyTo: m.replyTo
      ? { id: m.replyTo.id, senderName: m.replyTo.sender?.name ?? null, body: m.replyTo.deletedAt ? null : (m.replyTo.body?.slice(0, 140) ?? null), removed: !!m.replyTo.deletedAt }
      : null,
    createdAt: m.createdAt.toISOString(),
    removed,
  };
}

/** Membership and moderation checks shared by every chat service. */
@Injectable()
export class ChatAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** The caller's live membership, or 404 (never reveal that a conversation exists). */
  async member(userId: string, conversationId: string, db: PrismaService | Tx = this.prisma) {
    const m = await db.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      include: { conversation: true },
    });
    // MEETING chats are reachable by their members (added on join); they are just not listed in Chat.
    if (!m || m.removedAt) throw AppError.notFound('Conversation not found.');
    return m;
  }

  /** Conversation mods/owners, and admins, may moderate. */
  canModerate(user: AuthUser, role: string) {
    return user.role === 'ADMIN' || role === 'MOD' || role === 'OWNER';
  }

  /** Admins can act on any conversation in their org even without being a member. */
  async forModeration(user: AuthUser, conversationId: string) {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conv) throw AppError.notFound('Conversation not found.');
    const me = await this.prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: user.id } } });
    if (user.role === 'ADMIN') {
      const sameOrg = await this.prisma.conversationMember.count({ where: { conversationId, user: { orgId: user.orgId } } });
      if (!sameOrg) throw AppError.notFound('Conversation not found.');
      return { conv, me };
    }
    if (!me || me.removedAt || !this.canModerate(user, me.role)) throw AppError.notFound('Conversation not found.');
    return { conv, me };
  }

  /** People whose messages I chose to hide. */
  async blockedIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.userBlock.findMany({ where: { userId }, select: { blockedUserId: true } });
    return rows.map((r) => r.blockedUserId);
  }
}
