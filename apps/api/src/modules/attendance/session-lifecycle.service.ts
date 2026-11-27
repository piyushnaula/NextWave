import { Injectable, Logger } from '@nestjs/common';
import { Ev, Rooms } from '@nextwave/shared';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { Counts } from './attendance.types';

/**
 * Session tallies shared by roll call and meeting attendance: counts per status, and the live
 * update the teacher's review screen listens to.
 */
@Injectable()
export class SessionLifecycleService {
  private readonly logger = new Logger(SessionLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async counts(sessionId: string): Promise<Counts> {
    const grouped = await this.prisma.attendanceRecord.groupBy({ by: ['status'], where: { sessionId, isGuest: false }, _count: { _all: true } });
    const c = Object.fromEntries(grouped.map((g) => [g.status, g._count._all])) as Partial<Record<string, number>>;
    const roster = grouped.reduce((n, g) => n + g._count._all, 0);
    const waiting = c.NOT_MARKED ?? 0;
    return {
      roster,
      present: c.PRESENT ?? 0,
      review: c.REVIEW ?? 0,
      absent: c.ABSENT ?? 0,
      excused: c.EXCUSED ?? 0,
      waiting,
      responded: roster - waiting,
    };
  }

  /** Live tallies to the teacher's review screen (meeting checks update it as answers arrive). */
  async broadcastCounts(sessionId: string) {
    try {
      const counts = await this.counts(sessionId);
      this.realtime.toRoom(Rooms.attendanceTeacher(sessionId), Ev.attendanceUpdate, { sessionId, counts, arrival: null });
    } catch (err) {
      this.logger.warn(`broadcast failed: ${(err as Error).message}`);
    }
  }
}
