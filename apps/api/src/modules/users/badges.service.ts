import { Injectable } from '@nestjs/common';
import type { Badges } from '@nextwave/shared';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../database/prisma.service';

/**
 * Sidebar counts. Each milestone wires its own counter here; the endpoint stays one cheap
 * round trip (all counts run in parallel and are simple indexed counts).
 */
@Injectable()
export class BadgesService {
  private readonly extra: ((user: AuthUser) => Promise<Partial<Badges>>)[] = [];

  constructor(private readonly prisma: PrismaService) {}

  /** Feature modules register additional counters (attendance review, appeals, announcements…). */
  register(fn: (user: AuthUser) => Promise<Partial<Badges>>) {
    this.extra.push(fn);
  }

  async forUser(user: AuthUser): Promise<Badges> {
    const base: Badges = {
      chatUnread: 0,
      chatsWithUnread: 0,
      announcementsToAct: 0,
      notificationsUnread: 0,
      review: 0,
      appeals: 0,
      pendingApprovals: 0,
      openReports: 0,
      belowLimit: 0,
    };
    const [notifications, chat, approvals] = await Promise.all([
      this.prisma.notification.count({ where: { userId: user.id, readAt: null } }),
      this.prisma.$queryRaw<{ unread: bigint | null; chats: bigint | null }[]>`
        SELECT SUM(c.last_seq - m.last_read_seq) AS unread,
               COUNT(*) FILTER (WHERE c.last_seq > m.last_read_seq) AS chats
        FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id
        WHERE m.user_id = ${user.id}::uuid AND m.removed_at IS NULL AND c.last_seq > m.last_read_seq`,
      user.role === 'ADMIN' ? this.prisma.user.count({ where: { status: 'PENDING' } }) : Promise.resolve(0),
    ]);
    base.notificationsUnread = notifications;
    base.chatUnread = Number(chat[0]?.unread ?? 0);
    base.chatsWithUnread = Number(chat[0]?.chats ?? 0);
    base.pendingApprovals = approvals;
    const parts = await Promise.all(this.extra.map((fn) => fn(user)));
    return Object.assign(base, ...parts);
  }
}
