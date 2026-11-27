import { Module, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { PresenceService } from '../../realtime/presence.service';
import { MediaService } from '../media/media.service';
import { BadgesService } from '../users/badges.service';
import { ChatAccessService } from './chat-access.service';
import { ChatNotifyService } from './chat-notify.service';
import { ConversationsController, MessagesController, ModerationController, PeopleController } from './chat.controller';
import { ChatGateway } from './chat.gateway';
import { ConversationsService } from './conversations.service';
import { MessagesService } from './messages.service';
import { ModerationService } from './moderation.service';

@Module({
  controllers: [ConversationsController, MessagesController, PeopleController, ModerationController],
  providers: [ChatAccessService, ChatNotifyService, MessagesService, ConversationsService, ModerationService, ChatGateway],
  exports: [MessagesService],
})
export class ChatModule implements OnModuleInit {
  constructor(
    private readonly badges: BadgesService,
    private readonly media: MediaService,
    private readonly moderation: ModerationService,
    private readonly presence: PresenceService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    this.badges.register(async (user) => (user.role === 'ADMIN' ? { openReports: await this.moderation.openReportCount(user) } : {}));
    // A chat file is readable by current members of a conversation where it was posted (and not removed).
    this.media.registerAccess('CHAT', async (user, media) => {
      const n = await this.prisma.message.count({
        where: { mediaId: media.id, deletedAt: null, conversation: { members: { some: { userId: user.id, removedAt: null } } } },
      });
      return n > 0;
    });
    // Online/offline changes go to the people I have direct chats with (not the whole campus).
    this.presence.setAudience(async (userId) => {
      const rows = await this.prisma.conversationMember.findMany({
        where: { removedAt: null, userId: { not: userId }, conversation: { type: 'DIRECT', members: { some: { userId, removedAt: null } } } },
        select: { userId: true },
      });
      return rows.map((r) => r.userId);
    });
  }
}
