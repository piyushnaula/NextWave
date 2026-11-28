import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  addRecordSchema,
  bulkExportSchema,
  createRollCallSchema,
  CSV_IMPORT_LIMITS,
  editRecordSchema,
  ErrorCode,
  rosterQuerySchema,
  sessionsQuerySchema,
  unlockSessionSchema,
} from '@nextwave/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { sendCsv } from '../../common/csv';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { ExportLimitGuard } from '../../common/guards/export-limit.guard';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { AttendanceShareService } from './attendance-share.service';
import { AttendanceService } from './attendance.service';
import { RollCallService } from './roll-call.service';

const searchQuery = z.object({ q: z.string().trim().min(1).max(60) });

/** Teacher / head side of attendance: roll call, CSV import, review, finalize, export. */
@Roles('FACULTY', 'HEAD', 'ADMIN')
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly sharing: AttendanceShareService,
    private readonly rollCalls: RollCallService,
  ) {}

  @Roles('FACULTY', 'HEAD')
  @Post('sessions/:id/share')
  @HttpCode(200)
  share(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sharing.share(u, id);
  }

  @Roles('FACULTY', 'HEAD')
  @Get('teaching')
  teaching(@CurrentUser() u: AuthUser) {
    return this.attendance.teaching(u);
  }

  // ── roll call / CSV import ──
  @Roles('FACULTY', 'HEAD')
  @Get('roll-calls/roster')
  roster(@CurrentUser() u: AuthUser, @Query(new ZodPipe(rosterQuerySchema)) q: z.infer<typeof rosterQuerySchema>) {
    return this.rollCalls.roster(u, q.sectionId, q.subjectId);
  }

  @Roles('FACULTY', 'HEAD')
  @Post('roll-calls')
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(createRollCallSchema)) body: z.infer<typeof createRollCallSchema>) {
    return this.rollCalls.create(u, body);
  }

  @Roles('FACULTY', 'HEAD')
  @UseGuards(ExportLimitGuard)
  @Get('csv-import/template.csv')
  async template(@CurrentUser() u: AuthUser, @Query(new ZodPipe(rosterQuerySchema)) q: z.infer<typeof rosterQuerySchema>, @Res() res: Response) {
    sendCsv(res, await this.rollCalls.template(u, q.sectionId, q.subjectId));
  }

  /** Parses the file and matches it to the roster; nothing is saved until the marks are confirmed. */
  @Roles('FACULTY', 'HEAD')
  @Post('csv-import/preview')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: CSV_IMPORT_LIMITS.maxBytes, files: 1 } }))
  preview(@CurrentUser() u: AuthUser, @Body(new ZodPipe(rosterQuerySchema)) body: z.infer<typeof rosterQuerySchema>, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw AppError.badRequest(ErrorCode.VALIDATION, 'Choose a CSV file.');
    if (!/\.csv$/i.test(file.originalname)) throw AppError.badRequest(ErrorCode.VALIDATION, 'Only .csv files are accepted.');
    return this.rollCalls.csvPreview(u, body.sectionId, body.subjectId, file.originalname.slice(0, 120), file.buffer.toString('utf8'));
  }

  @Get('sessions')
  list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(sessionsQuerySchema)) q: z.infer<typeof sessionsQuerySchema>) {
    return this.attendance.list(u, q);
  }

  @Roles('FACULTY', 'HEAD')
  @Get('review/next')
  next(@CurrentUser() u: AuthUser) {
    return this.attendance.nextToReview(u);
  }

  @UseGuards(ExportLimitGuard)
  @Post('sessions/export')
  async bulkExport(@CurrentUser() u: AuthUser, @Body(new ZodPipe(bulkExportSchema)) body: z.infer<typeof bulkExportSchema>, @Res() res: Response) {
    sendCsv(res, await this.attendance.exportCsv(u, body.sessionIds));
  }

  @Roles('FACULTY', 'HEAD')
  @Post('sessions/finalize-bulk')
  finalizeBulk(@CurrentUser() u: AuthUser, @Body(new ZodPipe(bulkExportSchema)) body: z.infer<typeof bulkExportSchema>) {
    return this.attendance.finalizeBulk(u, body.sessionIds);
  }

  @Get('sessions/:id')
  view(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.view(u, id);
  }

  @Roles('FACULTY', 'HEAD')
  @Post('sessions/:id/finalize')
  finalize(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.finalize(u, id);
  }

  @Roles('FACULTY', 'HEAD')
  @Patch('sessions/:id/records/:studentId')
  edit(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Body(new ZodPipe(editRecordSchema)) body: z.infer<typeof editRecordSchema>,
  ) {
    return this.attendance.editRecord(u, id, studentId, body);
  }

  @Roles('FACULTY', 'HEAD')
  @Post('sessions/:id/records')
  add(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(addRecordSchema)) body: z.infer<typeof addRecordSchema>) {
    return this.attendance.addRecord(u, id, body);
  }

  @Roles('FACULTY', 'HEAD')
  @Get('sessions/:id/roster-search')
  search(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(searchQuery)) q: z.infer<typeof searchQuery>) {
    return this.attendance.searchRoster(u, id, q.q);
  }

  @UseGuards(ExportLimitGuard)
  @Get('sessions/:id/export.csv')
  async export(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    sendCsv(res, await this.attendance.exportCsv(u, [id]));
  }
}

/** Admin unlock (AdminAudit "Unlock a final session"). */
@Roles('ADMIN')
@Controller('admin/attendance')
export class AdminAttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('final-sessions')
  finals(@CurrentUser() u: AuthUser) {
    return this.attendance.finalSessionsForAdmin(u.orgId);
  }

  @Post('sessions/:id/unlock')
  unlock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(unlockSessionSchema)) body: z.infer<typeof unlockSessionSchema>) {
    return this.attendance.unlock(u, id, body.reason);
  }
}
