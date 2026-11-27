import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { createMeetingSchema } from '@nextwave/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public, Roles } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { MeetingsService } from './meetings.service';

const lockBody = z.object({ lock: z.boolean() });

@Controller('meetings')
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.meetings.lists(u);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Get('options')
  options(@CurrentUser() u: AuthUser) {
    return this.meetings.formOptions(u);
  }

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Post()
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(createMeetingSchema)) body: z.infer<typeof createMeetingSchema>) {
    return this.meetings.create(u, body);
  }

  @Get(':id')
  detail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.detail(u, id);
  }

  @Delete(':id')
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.cancel(u, id);
  }

  @Post(':id/join-token')
  @HttpCode(200)
  join(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.joinToken(u, id);
  }

  @Post(':id/reminder')
  @HttpCode(200)
  remind(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.toggleReminder(u, id, true);
  }

  @Delete(':id/reminder')
  unremind(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.toggleReminder(u, id, false);
  }

  @Get(':id/calendar.ics')
  async ics(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.meetings.ics(u, id);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    res.send(f.body);
  }

  @Get(':id/people')
  people(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.people(u, id);
  }

  @Post(':id/participants/:userId/mute')
  @HttpCode(200)
  mute(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.meetings.muteParticipant(u, id, userId);
  }

  @Post(':id/participants/:userId/allow-mic')
  @HttpCode(200)
  allowMic(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.meetings.allowMic(u, id, userId);
  }

  @Post(':id/participants/:userId/remove')
  @HttpCode(200)
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.meetings.removeParticipant(u, id, userId);
  }

  @Post(':id/mics')
  @HttpCode(200)
  mics(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(lockBody)) body: z.infer<typeof lockBody>) {
    return this.meetings.muteAll(u, id, body.lock);
  }

  @Post(':id/end')
  @HttpCode(200)
  end(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.end(u, id);
  }
}

/** LiveKit → us. Authenticated by the webhook signature, not a user session. */
@Controller('webhooks')
export class LiveKitWebhookController {
  constructor(private readonly meetings: MeetingsService) {}

  @Public()
  @Post('livekit')
  @HttpCode(200)
  livekit(@Req() req: Request, @Headers('authorization') auth: string | undefined) {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    return this.meetings.webhook(raw, auth);
  }
}
