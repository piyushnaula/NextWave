import { Inject, Injectable, Logger } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import { Rooms } from '@nextwave/shared';
import Redis from 'ioredis';
import type { Server } from 'socket.io';
import { REDIS } from '../redis/redis.module';

/**
 * Emits realtime events from services. Inside the API process it uses the live Socket.IO
 * server; in the worker process (no sockets) it publishes through the Redis emitter,
 * which the Redis adapter in every API instance delivers to the right sockets.
 */
@Injectable()
export class RealtimeService {
  private server?: Server;
  private emitter?: Emitter;
  private readonly logger = new Logger(RealtimeService.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  attachServer(server: Server) {
    this.server = server;
  }

  private target() {
    if (this.server) return this.server;
    this.emitter ??= new Emitter(this.redis);
    return this.emitter;
  }

  toRoom(room: string | string[], event: string, payload: unknown) {
    try {
      this.target().to(room).emit(event, payload);
    } catch (err) {
      // Realtime is best-effort; the data is already committed and clients resync on reconnect.
      this.logger.warn(`emit ${event} failed: ${(err as Error).message}`);
    }
  }

  toUser(userId: string | string[], event: string, payload: unknown) {
    const ids = Array.isArray(userId) ? userId : [userId];
    if (ids.length) this.toRoom(ids.map(Rooms.user), event, payload);
  }

  /** Make every socket of a user join/leave a room (e.g. after being added to a conversation). */
  async joinUserTo(userId: string, room: string) {
    this.target().in(Rooms.user(userId)).socketsJoin(room);
  }
  async removeUserFrom(userId: string, room: string) {
    this.target().in(Rooms.user(userId)).socketsLeave(room);
  }
  async disconnectUser(userId: string) {
    this.target().in(Rooms.user(userId)).disconnectSockets(true);
  }

  /** Socket ids currently in a room (API process only; used for presence counts). */
  async roomSize(room: string): Promise<number> {
    if (!this.server) return 0;
    const sockets = await this.server.in(room).fetchSockets();
    return sockets.length;
  }
}
