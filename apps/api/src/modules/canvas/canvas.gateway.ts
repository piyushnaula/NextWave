import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import {
  CANVAS_LIMITS,
  CanvasElement,
  canvasJoinSchema,
  canvasModeSchema,
  canvasPointerSchema,
  canvasRestoreSchema,
  canvasUpdateSchema,
  canvasUserSchema,
  Ev,
  Rooms,
} from '@nextwave/shared';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { AuthedSocket, handleWs } from '../../realtime/ws';
import { CanvasService } from './canvas.service';
import { canvasDecisions, timeOp } from '../../metrics/metrics';

/** Cursor labels need the display name; cache it per process (cleared when full). */
const NAME_CACHE_MAX = 5000;

/**
 * Canvas socket events. `canvas:join` runs the meeting access check and puts the socket in the
 * board room; every later event requires that room membership (removed people are taken out),
 * and the service re-checks host-only operations.
 */
@WebSocketGateway({ path: '/socket.io' })
export class CanvasGateway {
  private readonly names = new Map<string, string>();

  constructor(
    private readonly canvas: CanvasService,
    private readonly rate: RateLimitService,
    private readonly realtime: RealtimeService,
    private readonly prisma: PrismaService,
  ) {}

  /** Room membership is the proof the socket passed `canvas:join` and was not removed since. */
  private async joined(client: AuthedSocket, meetingId: string) {
    const ref = await this.canvas.ref(meetingId);
    if (!client.rooms.has(Rooms.board(ref.boardId)))
      throw AppError.notFound('Join the canvas first.');
    return ref;
  }

  @SubscribeMessage(Ev.canvasJoin)
  join(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasJoinSchema, payload, async (user, { meetingId }) => {
      // A join loads the whole board; reconnect storms are fine, a loop is not.
      await this.rate.enforce(
        `cv:join:${user.id}`,
        30,
        60,
        'Too many canvas joins. Wait a moment.',
      );
      const state = await this.canvas.state(user, meetingId);
      await client.join(Rooms.board(state.boardId));
      await this.canvas.hostPresence(
        user,
        { boardId: state.boardId, meetingId, hostId: state.hostId },
        true,
        state.hostName,
      );
      return state;
    });
  }

  /** Back to the video view: stop receiving board traffic (re-join brings the full state). */
  @SubscribeMessage(Ev.canvasLeave)
  leave(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasJoinSchema, payload, async (user, { meetingId }) => {
      const board = await this.prisma.canvasBoard.findUnique({
        where: { meetingId },
        select: { id: true },
      });
      if (board) {
        await client.leave(Rooms.board(board.id));
        // Only a socket that was on the board can take the host off it (no "close" from outside).
        const ref = await this.canvas.ref(meetingId).catch(() => null);
        if (ref) await this.canvas.hostPresence(user, ref, false);
      }
      return { left: true };
    });
  }

  @SubscribeMessage(Ev.canvasUpdate)
  update(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasUpdateSchema, payload, async (user, { meetingId, elements }) => {
      const end = timeOp('canvas');
      const ref = await this.joined(client, meetingId);
      const { ack, broadcast, rejections } = await this.canvas
        .update(user, ref, elements as CanvasElement[])
        .finally(end);
      canvasDecisions.inc({ result: 'accepted' }, ack.accepted.length);
      if (rejections.length) canvasDecisions.inc({ result: 'rejected' }, rejections.length);
      if (broadcast.length)
        client.to(Rooms.board(ref.boardId)).emit(Ev.canvasUpdate, {
          meetingId,
          seq: Math.max(...ack.accepted.map((a) => a.seq)),
          elements: broadcast,
          actorId: user.id,
        });
      // The host hears about rule breaks (not ordinary first-writer-wins races).
      const notable = rejections.filter((r) => r.reason !== 'STALE');
      if (notable.length && user.id !== ref.hostId)
        this.realtime.toUser(ref.hostId, Ev.canvasRejected, {
          meetingId,
          actorId: user.id,
          rejections: notable,
        });
      return ack;
    });
  }

  @SubscribeMessage(Ev.canvasPointer)
  pointer(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasPointerSchema, payload, async (user, { meetingId, x, y }) => {
      const hit = await this.rate.hit(`cv:ptr:${user.id}`, 1);
      if (hit.count > CANVAS_LIMITS.pointersPerSecond) return { ok: false };
      const ref = await this.joined(client, meetingId);
      let name = this.names.get(user.id);
      if (!name) {
        name = (
          await this.prisma.user.findUniqueOrThrow({
            where: { id: user.id },
            select: { name: true },
          })
        ).name;
        // Bounded: a long-running process must not grow one entry per user forever.
        if (this.names.size >= NAME_CACHE_MAX) this.names.clear();
        this.names.set(user.id, name);
      }
      client
        .to(Rooms.board(ref.boardId))
        .volatile.emit(Ev.canvasPointer, { meetingId, userId: user.id, name, x, y });
      return { ok: true };
    });
  }

  @SubscribeMessage(Ev.canvasMode)
  mode(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasModeSchema, payload, async (user, { meetingId, mode }) =>
      this.canvas.setMode(user, await this.joined(client, meetingId), mode),
    );
  }

  @SubscribeMessage(Ev.canvasBlock)
  block(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasUserSchema, payload, async (user, { meetingId, userId }) =>
      this.canvas.setBlocked(user, await this.joined(client, meetingId), userId, true),
    );
  }

  @SubscribeMessage(Ev.canvasUnblock)
  unblock(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasUserSchema, payload, async (user, { meetingId, userId }) =>
      this.canvas.setBlocked(user, await this.joined(client, meetingId), userId, false),
    );
  }

  @SubscribeMessage(Ev.canvasClear)
  clear(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasJoinSchema, payload, async (user, { meetingId }) =>
      this.canvas.clear(user, await this.joined(client, meetingId)),
    );
  }

  @SubscribeMessage(Ev.canvasUndoClear)
  undoClear(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasJoinSchema, payload, async (user, { meetingId }) =>
      this.canvas.undoClear(user, await this.joined(client, meetingId)),
    );
  }

  @SubscribeMessage(Ev.canvasRestore)
  restore(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, canvasRestoreSchema, payload, async (user, { meetingId, elementIds }) =>
      this.canvas.restore(user, await this.joined(client, meetingId), elementIds),
    );
  }
}
