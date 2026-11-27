import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { cursorUpdateSchema, Ev, Rooms, sendMessageSchema, syncSchema, typingSchema } from '@nextwave/shared';
import { PrismaService } from '../../database/prisma.service';
import { PresenceService } from '../../realtime/presence.service';
import { AuthedSocket, handleWs } from '../../realtime/ws';
import { ChatAccessService } from './chat-access.service';
import { MessagesService } from './messages.service';

const TYPING_CACHE_MS = 60_000;
/** Server-side floor between typing events per user and conversation (clients send every ~3 s). */
const TYPING_MIN_GAP_MS = 1000;

/**
 * Chat socket events. Every handler re-checks membership in the services, so a socket that
 * stayed in a room after being removed still cannot send or read.
 */
@WebSocketGateway({ path: '/socket.io' })
export class ChatGateway {
  /** userId:convId → { name, until } — typing fires often, so membership is cached briefly. */
  private readonly typingCache = new Map<string, { name: string; until: number }>();
  private readonly lastTyping = new Map<string, number>();

  constructor(
    private readonly messages: MessagesService,
    private readonly access: ChatAccessService,
    private readonly prisma: PrismaService,
    private readonly presence: PresenceService,
  ) {}

  @SubscribeMessage(Ev.chatSend)
  send(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, sendMessageSchema, payload, (user, input) => this.messages.send(user, input));
  }

  @SubscribeMessage(Ev.chatDelivered)
  delivered(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, cursorUpdateSchema, payload, (user, i) => this.messages.moveCursor(user, i.conversationId, i.seq, 'delivered'));
  }

  @SubscribeMessage(Ev.chatRead)
  read(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, cursorUpdateSchema, payload, (user, i) => this.messages.moveCursor(user, i.conversationId, i.seq, 'read'));
  }

  @SubscribeMessage(Ev.chatSync)
  sync(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, syncSchema, payload, (user, i) => this.messages.sync(user, i.cursors));
  }

  @SubscribeMessage(Ev.chatTyping)
  typing(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, typingSchema, payload, async (user, i) => {
      const key = `${user.id}:${i.conversationId}`;
      // A socket removed from the room (kicked, left) may not broadcast into it, even while cached.
      if (!client.rooms.has(Rooms.conversation(i.conversationId))) return { ok: false };
      const now = Date.now();
      if (i.typing && now - (this.lastTyping.get(key) ?? 0) < TYPING_MIN_GAP_MS) return { ok: true, throttled: true };
      this.lastTyping.set(key, now);
      let hit = this.typingCache.get(key);
      if (!hit || hit.until < Date.now()) {
        const m = await this.access.member(user.id, i.conversationId);
        if (m.conversation.readOnly && m.role === 'MEMBER') return { ok: false };
        const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } });
        hit = { name: u.name, until: Date.now() + TYPING_CACHE_MS };
        this.typingCache.set(key, hit);
      }
      void this.presence.touch(user.id);
      client.to(Rooms.conversation(i.conversationId)).emit(Ev.chatTyping, { conversationId: i.conversationId, userId: user.id, name: hit.name, typing: i.typing });
      return { ok: true };
    });
  }
}
