import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { Ev, meetingHandSchema, meetingIdSchema, Rooms } from '@nextwave/shared';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { AuthedSocket, handleWs } from '../../realtime/ws';
import { MeetingsService } from './meetings.service';

/** Room-level socket events: join the meeting room (+ its chat), raise / lower a hand. */
@WebSocketGateway({ path: '/socket.io' })
export class MeetingsGateway {
  constructor(
    private readonly meetings: MeetingsService,
    private readonly rate: RateLimitService,
  ) {}

  @SubscribeMessage(Ev.meetingJoin)
  join(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, meetingIdSchema, payload, async (user, { meetingId }) => {
      const state = await this.meetings.socketJoin(user, meetingId);
      await client.join([Rooms.meeting(meetingId), ...(state.chatId ? [Rooms.conversation(state.chatId)] : [])]);
      return state;
    });
  }

  @SubscribeMessage(Ev.meetingLeave)
  leave(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, meetingIdSchema, payload, async (_user, { meetingId }) => {
      await client.leave(Rooms.meeting(meetingId));
      return { left: true };
    });
  }

  @SubscribeMessage(Ev.meetingHand)
  hand(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, meetingHandSchema, payload, async (user, { meetingId, up }) => {
      // Only sockets that passed meeting:join (and were not removed since) may raise a hand.
      if (!client.rooms.has(Rooms.meeting(meetingId))) throw AppError.notFound('Meeting not found.');
      await this.rate.enforce(`mt:hand:${user.id}`, 20, 60, 'Slow down a little.');
      return this.meetings.setHand(user, meetingId, up);
    });
  }
}
