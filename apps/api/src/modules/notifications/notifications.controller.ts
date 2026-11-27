import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { notificationsQuery, readAllSchema } from '@nextwave/shared';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { NotificationsService } from './notifications.service';

/** The signed-in user's inbox. Every query is filtered by the caller's id. */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(notificationsQuery)) q: z.infer<typeof notificationsQuery>) {
    return this.notifications.list(u.id, q);
  }

  @Post('read-all')
  @HttpCode(200)
  readAll(@CurrentUser() u: AuthUser, @Body(new ZodPipe(readAllSchema)) body: z.infer<typeof readAllSchema>) {
    return this.notifications.markAllRead(u.id, body.category);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(u.id, id);
  }
}
