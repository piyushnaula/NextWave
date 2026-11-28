import { Logger } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Rooms } from '@nextwave/shared';
import type { Server } from 'socket.io';
import { PrismaService } from '../database/prisma.service';
import { TokenService } from '../modules/auth/token.service';
import { PresenceService } from './presence.service';
import { RealtimeService } from './realtime.service';
import type { AuthedSocket } from './ws';
import { socketsGauge } from '../metrics/metrics';

/**
 * Owns the single Socket.IO server: authenticates every connection with the access JWT
 * (handshake `auth.token`) and joins the user's personal, section and conversation rooms. Feature gateways
 * (chat, attendance, meetings, canvas) only register event handlers on this same server.
 */
@WebSocketGateway({ path: '/socket.io' })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly presence: PresenceService,
  ) {}

  afterInit(server: Server) {
    this.realtime.attachServer(server);
    server.use((socket, next) => {
      const token = (socket.handshake.auth as { token?: unknown })?.token;
      if (typeof token !== 'string') return next(new Error('UNAUTHENTICATED'));
      this.tokens
        .verifyAccess(token)
        .then((user) => {
          // Same rule as the HTTP guard: no realtime until the temporary password is replaced.
          if (user.mustChangePassword) return next(new Error('UNAUTHENTICATED'));
          (socket as AuthedSocket).data.user = user;
          next();
        })
        .catch(() => next(new Error('UNAUTHENTICATED')));
    });
  }

  async handleConnection(client: AuthedSocket) {
    const user = client.data.user;
    if (!user) return client.disconnect(true);
    socketsGauge.inc();
    try {
      await this.joinRooms(client, user);
    } catch (err) {
      // Nest does not await this hook: an uncaught rejection here (database or Redis blip during a
      // reconnect storm) would take the whole process down. Drop the socket; the client retries.
      this.logger.warn(`socket setup failed for ${user.id}: ${(err as Error).message}`);
      client.disconnect(true);
    }
  }

  private async joinRooms(client: AuthedSocket, user: NonNullable<AuthedSocket['data']['user']>) {
    const rooms = [Rooms.user(user.id)];
    if (user.role === 'ADMIN') rooms.push(Rooms.admins());
    const sections = await this.prisma.unitMember.findMany({
      where: { userId: user.id, unit: { type: 'SECTION', archivedAt: null } },
      select: { unitId: true },
    });
    for (const s of sections) rooms.push(Rooms.section(s.unitId));
    // Chat fan-out goes to conversation rooms; membership changes later move sockets in/out.
    const convs = await this.prisma.conversationMember.findMany({
      where: { userId: user.id, removedAt: null, conversation: { type: { not: 'MEETING' } } },
      select: { conversationId: true },
    });
    for (const c of convs) rooms.push(Rooms.conversation(c.conversationId));
    await client.join(rooms);
    await this.presence.connected(user.id, client.id);
    // Every answered ping (20 s) renews "online". The key's expiry is only a safety net for a
    // crashed server; it used to be renewed by typing alone, so a reader went "offline" after 2 minutes.
    client.conn.on('heartbeat', () => void this.presence.touch(user.id).catch(() => undefined));
  }

  async handleDisconnect(client: AuthedSocket) {
    const user = client.data.user;
    if (!user) return;
    socketsGauge.dec();
    // Best effort: the presence key expires by itself if this fails.
    await this.presence.disconnected(user.id, client.id).catch((err: Error) => this.logger.warn(`presence cleanup failed: ${err.message}`));
  }
}
