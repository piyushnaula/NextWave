import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { Ev, Rooms } from '@nextwave/shared';
import { z } from 'zod';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../database/prisma.service';
import { OrgQueryService } from '../org/org-query.service';
import { AuthedSocket, handleWs } from '../../realtime/ws';

const subscribeSchema = z.object({ sessionId: z.string().uuid() });

/** Teacher screens (projector, review) join the session room to receive live tallies and arrivals. */
@WebSocketGateway({ path: '/socket.io' })
export class AttendanceGateway {
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
  ) {}

  @SubscribeMessage(Ev.attendanceSubscribe)
  subscribe(@ConnectedSocket() client: AuthedSocket, @MessageBody() payload: unknown) {
    return handleWs(client, subscribeSchema, payload, async (user, { sessionId }) => {
      const s = await this.prisma.attendanceSession.findUnique({ where: { id: sessionId }, select: { teacherId: true, sectionId: true } });
      const allowed = !!s && (s.teacherId === user.id || (user.role === 'HEAD' && (await this.org.canManageSection(user.id, 'HEAD', s.sectionId))));
      if (!allowed) throw AppError.notFound('Session not found.');
      await client.join(Rooms.attendanceTeacher(sessionId));
      return { joined: true };
    });
  }
}
