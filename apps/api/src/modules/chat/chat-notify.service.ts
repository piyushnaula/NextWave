import { Injectable } from '@nestjs/common';
import { ChatMessage, Ev } from '@nextwave/shared';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import { chatNotificationTitle, firstName, messagePreview } from './chat.logic';

/**
 * Chat alerts are collapsed: each person has at most one unread inbox row per conversation
 * ("4 new messages in Section B" + the latest line). Only the first unread message pushes to
 * the phone; later ones just update the row, so a busy group cannot spam anyone.
 */
@Injectable()
export class ChatNotifyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  async onMessage(m: ChatMessage) {
    if (!m.sender || m.type === 'SYSTEM') return;
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id: m.conversationId }, select: { type: true, title: true, shortTitle: true } });
    // In-meeting chat is read live in the room; no inbox rows or pushes.
    if (conv.type === 'MEETING') return;
    const now = new Date();
    const members = await this.prisma.conversationMember.findMany({
      where: {
        conversationId: m.conversationId,
        removedAt: null,
        userId: { not: m.sender.id },
        OR: [{ notifyMutedUntil: null }, { notifyMutedUntil: { lte: now } }],
        user: { status: 'ACTIVE' },
      },
      select: { userId: true },
    });
    const blockedBy = await this.prisma.userBlock.findMany({ where: { blockedUserId: m.sender.id }, select: { userId: true } });
    const skip = new Set(blockedBy.map((b) => b.userId));
    const recipients = members.map((x) => x.userId).filter((id) => !skip.has(id));
    if (!recipients.length) return;

    const direct = conv.type === 'DIRECT';
    const title = conv.shortTitle ?? conv.title ?? 'a group';
    const preview = messagePreview({ type: m.type, body: m.body, removed: false, fileName: m.media?.fileName });
    const body = direct ? preview : `${firstName(m.sender.name)}: ${preview}`;
    const link = `/chat/${m.conversationId}`;
    const count = (n: number) => chatNotificationTitle(n, direct, title, m.sender!.name);

    // Bump existing unread rows in one statement. A bumped row has ≥ 2 messages, so the title is
    // always the plural form: "<n> new messages in …" (same wording as chatNotificationTitle).
    const pluralSuffix = count(2).replace(/^2/, '');
    // Serialised per conversation (advisory lock), so a burst of messages cannot create two
    // unread rows for the same person.
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`chat-notify:${m.conversationId}`}))`;
      const bumped = await tx.$queryRaw<{ user_id: string }[]>`
        UPDATE notifications
        SET data = jsonb_set(data, '{count}', to_jsonb(COALESCE((data->>'count')::int, 1) + 1)),
            title = (COALESCE((data->>'count')::int, 1) + 1)::text || ${pluralSuffix},
            body = ${body}, created_at = ${now}
        WHERE user_id = ANY(${recipients}::uuid[]) AND category = 'CHAT' AND read_at IS NULL
          AND data->>'conversationId' = ${m.conversationId}
        RETURNING user_id`;
      const bumpedSet = new Set(bumped.map((b) => b.user_id));
      if (bumped.length) this.realtime.toUser([...bumpedSet], Ev.notificationNew, { category: 'CHAT', kind: 'chat', title, body, link, createdAt: now.toISOString() });
      const fresh = recipients.filter((id) => !bumpedSet.has(id));
      if (fresh.length)
        await this.notifications.notify(
          {
            userIds: fresh,
            category: 'CHAT',
            kind: 'chat',
            title: count(1),
            body,
            link,
            pref: 'chat',
            tag: `chat-${m.conversationId}`,
            extra: { conversationId: m.conversationId, count: 1 },
          },
          tx,
        );
    });
  }

  /** Opening a conversation (read up to the end) clears its collapsed inbox row. */
  async markConversationRead(userId: string, conversationId: string) {
    await this.prisma.$executeRaw`
      UPDATE notifications SET read_at = now()
      WHERE user_id = ${userId}::uuid AND category = 'CHAT' AND read_at IS NULL AND data->>'conversationId' = ${conversationId}`;
  }
}
