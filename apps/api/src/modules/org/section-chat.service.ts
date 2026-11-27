import { Injectable } from '@nestjs/common';
import { Rooms } from '@nextwave/shared';
import { PrismaService, Tx } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';

/**
 * Keeps section chats in sync with the roster (FR-8): every section has one SECTION
 * conversation; students are members, teachers are moderators.
 */
@Injectable()
export class SectionChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async ensureForSection(tx: Tx, section: { id: string; shortName: string }, labels: { course: string; year: string }) {
    const existing = await tx.conversation.findFirst({ where: { type: 'SECTION', unitId: section.id } });
    if (existing) return existing;
    return tx.conversation.create({
      data: {
        type: 'SECTION',
        unitId: section.id,
        title: `${labels.course} ${labels.year} · Section ${section.shortName}`,
        shortTitle: `${labels.course} ${labels.year} · Sec ${section.shortName}`,
        about: `Made when Section ${section.shortName} was created. Members come from the roster.`,
      },
    });
  }

  async addMember(tx: Tx, sectionId: string, userId: string, role: 'MEMBER' | 'MOD' = 'MEMBER') {
    const conv = await tx.conversation.findFirst({ where: { type: 'SECTION', unitId: sectionId }, select: { id: true } });
    if (!conv) return null;
    await tx.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: conv.id, userId } },
      create: { conversationId: conv.id, userId, role },
      update: { removedAt: null, role },
    });
    return conv.id;
  }

  async removeMember(tx: Tx, sectionId: string, userId: string) {
    const conv = await tx.conversation.findFirst({ where: { type: 'SECTION', unitId: sectionId }, select: { id: true } });
    if (!conv) return null;
    await tx.conversationMember.updateMany({ where: { conversationId: conv.id, userId }, data: { removedAt: new Date() } });
    return conv.id;
  }

  /** After commit: move the user's open sockets into/out of the right rooms. */
  async syncSockets(userId: string, opts: { joinSection?: string; leaveSection?: string; joinConv?: string | null; leaveConv?: string | null }) {
    if (opts.joinSection) await this.realtime.joinUserTo(userId, Rooms.section(opts.joinSection));
    if (opts.leaveSection) await this.realtime.removeUserFrom(userId, Rooms.section(opts.leaveSection));
    if (opts.joinConv) await this.realtime.joinUserTo(userId, Rooms.conversation(opts.joinConv));
    if (opts.leaveConv) await this.realtime.removeUserFrom(userId, Rooms.conversation(opts.leaveConv));
  }
}
