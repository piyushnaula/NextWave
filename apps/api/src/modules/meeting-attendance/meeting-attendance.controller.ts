import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { takeAttendanceSchema, TakeAttendanceInput } from '@nextwave/shared';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { MeetingAttendanceService } from './meeting-attendance.service';
import { MeetingRecapService } from './meeting-recap.service';

/**
 * Meeting attendance. Taking a snapshot is host-only; the review view is for the host, the head
 * of the section's course and admins (404 for everyone else). Record edits, finalize and CSV use
 * the shared attendance-session endpoints (`/attendance/sessions/:id/...`).
 */
@Controller('meetings/:id/attendance')
export class MeetingAttendanceController {
  constructor(private readonly attendance: MeetingAttendanceService) {}

  @Roles('FACULTY', 'HEAD', 'ADMIN')
  @Get()
  view(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.view(u, id);
  }

  @Roles('FACULTY', 'HEAD')
  @Post()
  take(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(takeAttendanceSchema)) body: TakeAttendanceInput,
  ) {
    return this.attendance.take(u, id, body);
  }

  @Roles('FACULTY', 'HEAD')
  @Post('checks/:checkId/stop')
  @HttpCode(200)
  stop(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('checkId', ParseUUIDPipe) checkId: string,
  ) {
    return this.attendance.stop(u, id, checkId);
  }
}

/** After-class pack: everyone who could join the class (attendance figures for teachers only). */
@Controller('meetings/:id/recap')
export class MeetingRecapController {
  constructor(private readonly recaps: MeetingRecapService) {}

  @Get()
  recap(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.recaps.recap(u, id);
  }
}
