import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { Ev, presenceOkSchema, Rooms } from '@nextwave/shared';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { AuthedSocket, handleWs } from '../../realtime/ws';
import { MeetingAttendanceService } from './meeting-attendance.service';

/** "I'm here": only sockets that passed `meeting:join` (and were not removed since) may answer. */
@WebSocketGateway({ path: '/socket.io' })
export class MeetingAttendanceGateway {
  constructor(
    private readonly attendance: MeetingAttendanceService,
    private readonly rate: RateLimitService,
  ) {}

  @SubscribeMessage(Ev.meetingPresenceOk)
  presenceOk(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, presenceOkSchema, payload, async (user, { meetingId, checkId }) => {
      if (!client.rooms.has(Rooms.meeting(meetingId)))
        throw AppError.notFound('Meeting not found.');
      await this.rate.enforce(`mt:presence:${user.id}`, 10, 60, 'Slow down a little.');
      return this.attendance.respond(user, meetingId, checkId);
    });
  }
}
