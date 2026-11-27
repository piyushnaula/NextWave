import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../database/prisma.service';
import { MessagesService } from '../chat/messages.service';
import { AttendanceService } from './attendance.service';

/** Deterministic UUID (v5-shaped) from a seed: the same summary always has the same message id. */
export function stableUuid(seed: string): string {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * "Copy summary to chat": posts the session's result line into the section chat as the teacher.
 * The message id is derived from the session, so clicking twice posts once (chat idempotency).
 */
@Injectable()
export class AttendanceShareService {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly messages: MessagesService,
    private readonly prisma: PrismaService,
  ) {}

  async share(user: AuthUser, sessionId: string) {
    const v = await this.attendance.view(user, sessionId);
    const conv = await this.prisma.conversation.findFirst({ where: { type: 'SECTION', unitId: v.section.id }, select: { id: true } });
    if (!conv) throw AppError.notFound('This section has no chat yet.');
    const day = new Date(v.opensAt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
    const absent = v.counts.absent + v.counts.review;
    const body = `Attendance · ${v.subject.shortName} · ${day}: ${v.counts.present} present, ${absent} absent, ${v.counts.excused} excused (${v.counts.roster} on roster).${v.status === 'FINAL' ? ' Final.' : ' Still in review.'} Think a mark is wrong? Appeal from My attendance.`;
    const ack = await this.messages.send(user, { clientMsgId: stableUuid(`attendance-summary:${sessionId}`), conversationId: conv.id, body });
    return { conversationId: conv.id, duplicate: ack.duplicate };
  }
}
