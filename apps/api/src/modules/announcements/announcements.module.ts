import { Module, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { MediaService } from '../media/media.service';
import { BadgesService } from '../users/badges.service';
import { AnnouncementStatsService } from './announcement-stats.service';
import { AnnouncementsController } from './announcements.controller';
import { AnnouncementsService } from './announcements.service';

@Module({
  controllers: [AnnouncementsController],
  providers: [AnnouncementsService, AnnouncementStatsService],
  exports: [AnnouncementsService],
})
export class AnnouncementsModule implements OnModuleInit {
  constructor(
    private readonly badges: BadgesService,
    private readonly media: MediaService,
    private readonly announcements: AnnouncementsService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    this.badges.register(async (user) => ({ announcementsToAct: await this.announcements.toActCount(user) }));
    // An announcement attachment is readable by anyone who can see a notice it is attached to.
    this.media.registerAccess('ANNOUNCEMENT', async (user, media) => {
      const links = await this.prisma.announcementAttachment.findMany({ where: { mediaId: media.id }, select: { announcementId: true } });
      for (const l of links) if (await this.announcements.canView(user, l.announcementId)) return true;
      return false;
    });
  }
}
