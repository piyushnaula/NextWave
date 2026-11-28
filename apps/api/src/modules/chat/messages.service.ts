import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { CHAT_LIMITS, ChatMessage, ErrorCode, Ev, fileKind, MessageInfo, Rooms, SendAck, SendMessageInput } from '@nextwave/shared';
import { MessageType, Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { PrismaService, Tx } from '../../database/prisma.service';
import { FeatureFlagsService } from '../../policy/feature-flags.service';
import { PolicyService } from '../../policy/policy.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { ChatAccessService, messageInclude, toChatMessage } from './chat-access.service';
import { ChatNotifyService } from './chat-notify.service';
import { chatMessages, timeOp } from '../../metrics/metrics';

const KIND_TO_TYPE: Record<string, MessageType> = { img: 'IMAGE', video: 'VIDEO' };
/** Channels this big skip per-member receipts (a broadcast does not need "read by 240"). */
export const RECEIPT_MEMBER_LIMIT = 300;

interface LockedConversation {
  id: string;
  type: string;
  read_only: boolean;
  last_seq: bigint;
}

/**
 * Messages. Ordering and exactly-once are enforced in Postgres, not in memory:
 *  - the conversation row is locked (`FOR UPDATE`) while the next `seq` is taken, so two
 *    senders can never get the same number and numbers have no gaps;
 *  - `(sender_id, client_msg_id)` is unique, so a retried send (outbox, flaky network)
 *    returns the stored message instead of a duplicate.
 */
@Injectable()
export class MessagesService implements OnApplicationShutdown {
  private readonly logger = new Logger(MessagesService.name);
  /** Notification fan-outs still running after their send returned (awaited on shutdown). */
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
    private readonly realtime: RealtimeService,
    private readonly rate: RateLimitService,
    private readonly policy: PolicyService,
    private readonly flags: FeatureFlagsService,
    private readonly notify: ChatNotifyService,
  ) {}

  private ackOf(m: { id: string; seq: bigint; clientMsgId: string | null; createdAt: Date }, duplicate: boolean): SendAck {
    return { clientMsgId: m.clientMsgId ?? '', id: m.id, seq: Number(m.seq), createdAt: m.createdAt.toISOString(), duplicate };
  }

  private async existing(senderId: string, clientMsgId: string, db: PrismaService | Tx = this.prisma) {
    return db.message.findUnique({ where: { senderId_clientMsgId: { senderId, clientMsgId } } });
  }

  async send(user: AuthUser, input: SendMessageInput): Promise<SendAck> {
    const end = timeOp('chat');
    try {
      return await this.doSend(user, input);
    } finally {
      end();
    }
  }

  private async doSend(user: AuthUser, input: SendMessageInput): Promise<SendAck> {
    await this.flags.assertOn('chat');
    // Retries are answered before any limit is spent.
    const dup = await this.existing(user.id, input.clientMsgId);
    if (dup) {
      if (dup.conversationId !== input.conversationId) throw AppError.conflict(ErrorCode.CONFLICT, 'That message id was already used.');
      return this.ackOf(dup, true);
    }
    const { chat } = await this.policy.get(user.orgId);
    await this.rate.enforce(`chat:send:${user.id}`, chat.rateLimitPerMin, 60, 'You are sending messages too fast. Wait a moment.');

    let type: MessageType = 'TEXT';
    if (input.mediaId) {
      const media = await this.prisma.media.findFirst({ where: { id: input.mediaId, ownerId: user.id, purpose: 'CHAT', status: 'READY' } });
      if (!media) throw AppError.unprocessable(ErrorCode.MEDIA_NOT_READY, 'The file is missing, still uploading or was rejected.');
      type = KIND_TO_TYPE[fileKind(media.fileName)] ?? 'FILE';
    }
    const body = input.body?.trim() || null;

    let created;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        // Checks first, without locks: membership, read-only, mute, duplicate id, reply target.
        const me = await this.access.member(user.id, input.conversationId, tx);
        const conv = me.conversation;
        if (conv.readOnly && me.role === 'MEMBER') throw AppError.forbidden('Only teachers can post here.', ErrorCode.READ_ONLY);
        if (me.postMutedUntil && me.postMutedUntil > new Date())
          throw AppError.forbidden('A teacher muted you in this group.', ErrorCode.MUTED, { until: me.postMutedUntil.toISOString(), reason: me.muteReason });
        const raced = await this.existing(user.id, input.clientMsgId, tx);
        if (raced) return { message: raced, duplicate: true };
        if (input.replyToId) {
          const parent = await tx.message.count({ where: { id: input.replyToId, conversationId: conv.id } });
          if (!parent) throw AppError.badRequest(ErrorCode.VALIDATION, 'You can only reply to a message in this chat.');
        }
        // The seq bump takes the conversation row lock (held until commit), so it comes last:
        // in a busy section chat every sender queues on this lock, and holding it for three
        // statements instead of six roughly halves the queue (k6 chat run, M10).
        const now = new Date();
        const [bumped] = await tx.$queryRaw<{ last_seq: bigint }[]>`
          UPDATE conversations SET last_seq = last_seq + 1, last_message_at = GREATEST(last_message_at, ${now})
          WHERE id = ${conv.id}::uuid RETURNING last_seq`;
        const seq = bumped!.last_seq;
        const message = await tx.message.create({
          data: { conversationId: conv.id, seq, senderId: user.id, clientMsgId: input.clientMsgId, type, body, mediaId: input.mediaId ?? null, replyToId: input.replyToId ?? null, createdAt: now },
        });
        await tx.conversationMember.update({
          where: { conversationId_userId: { conversationId: conv.id, userId: user.id } },
          data: { lastReadSeq: seq, lastDeliveredSeq: seq },
        });
        return { message, duplicate: false };
      });
    } catch (err) {
      // Two different conversations raced on one clientMsgId: the unique index decides.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const d = await this.existing(user.id, input.clientMsgId);
        if (d && d.conversationId === input.conversationId) return this.ackOf(d, true);
        throw AppError.conflict(ErrorCode.CONFLICT, 'That message id was already used.');
      }
      throw err;
    }
    if (created.duplicate) return this.ackOf(created.message, true);

    chatMessages.inc();
    const full = await this.prisma.message.findUniqueOrThrow({ where: { id: created.message.id }, include: messageInclude });
    const dto = toChatMessage(full);
    this.realtime.toRoom(Rooms.conversation(dto.conversationId), Ev.chatNew, dto);
    // Alerts run after the ack so sending stays fast; they are tracked so shutdown can finish them.
    const job = this.notify.onMessage(dto).catch((e) => this.logger.warn(`chat notify failed: ${(e as Error).message}`));
    this.inFlight.add(job);
    void job.finally(() => this.inFlight.delete(job));
    return this.ackOf(created.message, false);
  }

  /** Waits for pending notification fan-outs (graceful shutdown, tests). */
  async drain() {
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  async onApplicationShutdown() {
    await this.drain();
  }

  /** System line ("X muted Y for 1 hour · spam"). Uses the same lock + seq as user messages. */
  async postSystem(tx: Tx, conversationId: string, text: string): Promise<string> {
    const [conv] = await tx.$queryRaw<LockedConversation[]>`SELECT id, type, read_only, last_seq FROM conversations WHERE id = ${conversationId}::uuid FOR UPDATE`;
    if (!conv) throw AppError.notFound('Conversation not found.');
    const seq = conv.last_seq + 1n;
    const now = new Date();
    const m = await tx.message.create({ data: { conversationId, seq, type: 'SYSTEM', body: text, createdAt: now } });
    await tx.conversation.update({ where: { id: conversationId }, data: { lastSeq: seq, lastMessageAt: now } });
    return m.id;
  }

  /** After the transaction commits: broadcast system lines created inside it. */
  async broadcast(messageIds: string[]) {
    if (!messageIds.length) return;
    const rows = await this.prisma.message.findMany({ where: { id: { in: messageIds } }, include: messageInclude, orderBy: { seq: 'asc' } });
    for (const r of rows) this.realtime.toRoom(Rooms.conversation(r.conversationId), Ev.chatNew, toChatMessage(r));
  }

  /** Messages I may see: not hidden by me, not from people I hid. */
  private async visibleWhere(userId: string, conversationId: string): Promise<Prisma.MessageWhereInput> {
    const blocked = await this.access.blockedIds(userId);
    return {
      conversationId,
      hides: { none: { userId } },
      ...(blocked.length ? { OR: [{ senderId: null }, { senderId: { notIn: blocked } }] } : {}),
    };
  }

  async history(user: AuthUser, conversationId: string, q: { beforeSeq?: number; afterSeq?: number; q?: string; limit: number }) {
    await this.access.member(user.id, conversationId);
    const base = await this.visibleWhere(user.id, conversationId);
    if (q.q) {
      const rows = await this.prisma.message.findMany({
        where: { ...base, deletedAt: null, type: { not: 'SYSTEM' }, body: { contains: q.q, mode: 'insensitive' } },
        include: messageInclude,
        orderBy: { seq: 'desc' },
        take: q.limit,
      });
      return { items: rows.map(toChatMessage), hasMore: rows.length === q.limit };
    }
    if (q.afterSeq !== undefined) {
      const rows = await this.prisma.message.findMany({ where: { ...base, seq: { gt: BigInt(q.afterSeq) } }, include: messageInclude, orderBy: { seq: 'asc' }, take: q.limit + 1 });
      return { items: rows.slice(0, q.limit).map(toChatMessage), hasMore: rows.length > q.limit };
    }
    const rows = await this.prisma.message.findMany({
      where: { ...base, ...(q.beforeSeq ? { seq: { lt: BigInt(q.beforeSeq) } } : {}) },
      include: messageInclude,
      orderBy: { seq: 'desc' },
      take: q.limit + 1,
    });
    return { items: rows.slice(0, q.limit).reverse().map(toChatMessage), hasMore: rows.length > q.limit };
  }

  /** Reconnect: everything after each client cursor, in order (bounded per conversation). */
  async sync(user: AuthUser, cursors: { conversationId: string; lastSeq: number }[]) {
    // Each call can read 200 messages per conversation: a real client syncs on reconnect, not in a loop.
    await this.rate.enforce(`chat:sync:${user.id}`, 30, 60, 'Too many refreshes. Wait a moment.');
    const ids = [...new Set(cursors.map((c) => c.conversationId))];
    const mine = await this.prisma.conversationMember.findMany({
      where: { userId: user.id, removedAt: null, conversationId: { in: ids } },
      select: { conversationId: true, conversation: { select: { lastSeq: true } } },
    });
    const out: { conversationId: string; messages: ChatMessage[]; truncated: boolean }[] = [];
    for (const m of mine) {
      const after = cursors.find((c) => c.conversationId === m.conversationId)!.lastSeq;
      if (Number(m.conversation.lastSeq) <= after) continue;
      const page = await this.history(user, m.conversationId, { afterSeq: after, limit: CHAT_LIMITS.syncPerConversation });
      out.push({ conversationId: m.conversationId, messages: page.items, truncated: page.hasMore });
    }
    return { conversations: out };
  }

  /**
   * Delivered / read cursors only move forward and never past the last message, so a buggy or
   * malicious client cannot claim to have read the future.
   */
  async moveCursor(user: AuthUser, conversationId: string, seq: number, kind: 'delivered' | 'read') {
    const m = await this.access.member(user.id, conversationId);
    const target = BigInt(Math.min(seq, Number(m.conversation.lastSeq)));
    const nextDelivered = target > m.lastDeliveredSeq ? target : m.lastDeliveredSeq;
    const nextRead = kind === 'read' && target > m.lastReadSeq ? target : m.lastReadSeq;
    if (nextDelivered === m.lastDeliveredSeq && nextRead === m.lastReadSeq) return { changed: false };
    // Conditional update: concurrent cursor moves can only push it further.
    await this.prisma.$executeRaw`
      UPDATE conversation_members
      SET last_delivered_seq = GREATEST(last_delivered_seq, ${nextDelivered}),
          last_read_seq = GREATEST(last_read_seq, ${nextRead})
      WHERE conversation_id = ${conversationId}::uuid AND user_id = ${user.id}::uuid`;
    if (kind === 'read' && nextRead >= m.conversation.lastSeq) await this.notify.markConversationRead(user.id, conversationId);
    const memberCount = await this.prisma.conversationMember.count({ where: { conversationId, removedAt: null } });
    if (memberCount <= RECEIPT_MEMBER_LIMIT && m.conversation.type !== 'BROADCAST')
      this.realtime.toRoom(Rooms.conversation(conversationId), Ev.chatReceipt, {
        conversationId,
        userId: user.id,
        lastDeliveredSeq: Number(nextDelivered),
        lastReadSeq: Number(nextRead),
      });
    this.realtime.toUser(user.id, Ev.badgesUpdate, {});
    return { changed: true };
  }

  async hideForMe(user: AuthUser, messageId: string) {
    const msg = await this.prisma.message.findUnique({ where: { id: messageId }, select: { conversationId: true } });
    if (!msg) throw AppError.notFound('Message not found.');
    await this.access.member(user.id, msg.conversationId);
    await this.prisma.messageHide.createMany({ data: [{ userId: user.id, messageId }], skipDuplicates: true });
    return { ok: true };
  }

  /** Who has received / read one of my messages (sender, or a moderator). */
  async info(user: AuthUser, messageId: string): Promise<MessageInfo> {
    const msg = await this.prisma.message.findUnique({ where: { id: messageId }, select: { conversationId: true, senderId: true, seq: true } });
    if (!msg) throw AppError.notFound('Message not found.');
    const me = await this.access.member(user.id, msg.conversationId);
    if (msg.senderId !== user.id && !this.access.canModerate(user, me.role)) throw AppError.notFound('Message not found.');
    const members = await this.prisma.conversationMember.findMany({
      where: { conversationId: msg.conversationId, removedAt: null, userId: { not: msg.senderId ?? undefined } },
      select: { userId: true, lastReadSeq: true, lastDeliveredSeq: true, user: { select: { name: true } } },
      orderBy: { user: { name: 'asc' } },
    });
    const readBy = members.filter((m) => m.lastReadSeq >= msg.seq);
    const delivered = members.filter((m) => m.lastReadSeq < msg.seq && m.lastDeliveredSeq >= msg.seq);
    return {
      readBy: readBy.map((m) => ({ id: m.userId, name: m.user.name })),
      deliveredTo: delivered.map((m) => ({ id: m.userId, name: m.user.name })),
      pending: members.length - readBy.length - delivered.length,
    };
  }
}
