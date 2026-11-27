import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { announcementFeedQuery, createAnnouncementSchema, cursorQuery, markReadSchema, updateAnnouncementSchema, uuid } from '@nextwave/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { AnnouncementStatsService } from './announcement-stats.service';
import { AnnouncementsService } from './announcements.service';
import { ExportLimitGuard } from '../../common/guards/export-limit.guard';

const reachBody = z.object({ targetUnitIds: z.array(uuid).min(1).max(50) });

/** Fixed routes are declared before `:id` so "feed", "mine" and "scope" never parse as ids. */
@Controller('announcements')
export class AnnouncementsController {
  constructor(
    private readonly announcements: AnnouncementsService,
    private readonly stats: AnnouncementStatsService,
  ) {}

  @Get('feed')
  feed(@CurrentUser() u: AuthUser, @Query(new ZodPipe(announcementFeedQuery)) q: z.infer<typeof announcementFeedQuery>) {
    return this.announcements.feed(u, q);
  }

  @Get('summary')
  summary(@CurrentUser() u: AuthUser) {
    return this.announcements.summary(u);
  }

  @Post('read')
  @HttpCode(200)
  readMany(@CurrentUser() u: AuthUser, @Body(new ZodPipe(markReadSchema)) body: z.infer<typeof markReadSchema>) {
    return this.announcements.markRead(u, body.ids);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Get('scope')
  scope(@CurrentUser() u: AuthUser) {
    return this.announcements.posterScope(u);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Post('reach')
  @HttpCode(200)
  reach(@CurrentUser() u: AuthUser, @Body(new ZodPipe(reachBody)) body: z.infer<typeof reachBody>) {
    return this.announcements.reach(u, body.targetUnitIds);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Get('mine')
  mine(@CurrentUser() u: AuthUser, @Query(new ZodPipe(cursorQuery)) q: z.infer<typeof cursorQuery>) {
    return this.stats.mine(u, q);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Post()
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(createAnnouncementSchema)) body: z.infer<typeof createAnnouncementSchema>) {
    return this.announcements.create(u, body);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.announcements.get(u, id);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateAnnouncementSchema)) body: z.infer<typeof updateAnnouncementSchema>) {
    return this.announcements.update(u, id, body);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.announcements.markRead(u, [id]);
  }

  @Post(':id/ack')
  @HttpCode(200)
  ack(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.announcements.acknowledge(u, id);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Get(':id/stats')
  statsFor(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.stats.stats(u, id);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @UseGuards(ExportLimitGuard)
  @Get(':id/non-ack.csv')
  async csv(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const file = await this.stats.pendingCsv(u, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(`﻿${file.csv}`);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Post(':id/remind')
  @HttpCode(200)
  remind(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.stats.remind(u, id);
  }
}
