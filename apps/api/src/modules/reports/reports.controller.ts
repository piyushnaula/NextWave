import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { courseReportQuery, CourseReportQuery, warnSchema, WarnInput } from '@nextwave/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { sendCsv } from '../../common/csv';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { MyAttendanceService } from './my-attendance.service';
import { ReportsService } from './reports.service';
import { ExportLimitGuard } from '../../common/guards/export-limit.guard';

const subjectQuery = z.object({ subjectId: z.string().uuid() });
/** My sections register: `offset` = newest classes to skip in the 12-class grid. */
const sectionQuery = subjectQuery.extend({
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

/** Student: my own attendance (records, reasons, appeals) and its CSV. */
@Roles('STUDENT')
@Controller('attendance/me')
export class MyAttendanceController {
  constructor(private readonly mine: MyAttendanceService) {}

  @Get()
  me(@CurrentUser() u: AuthUser) {
    return this.mine.me(u);
  }

  @UseGuards(ExportLimitGuard)
  @Get('export.csv')
  async csv(@CurrentUser() u: AuthUser, @Res() res: Response) {
    sendCsv(res, await this.mine.exportCsv(u));
  }
}

/** Section registers (teaching assignments) and course reports, role-scoped in the service. */
@Roles('FACULTY', 'HEAD', 'ADMIN')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Roles('FACULTY', 'HEAD')
  @Get('assignments')
  assignments(@CurrentUser() u: AuthUser) {
    return this.reports.assignments(u);
  }

  @Get('sections/:sectionId')
  section(
    @CurrentUser() u: AuthUser,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @Query(new ZodPipe(sectionQuery)) q: z.infer<typeof sectionQuery>,
  ) {
    return this.reports.sectionReport(u, sectionId, q.subjectId, q.offset);
  }

  @UseGuards(ExportLimitGuard)
  @Get('sections/:sectionId/export.csv')
  async sectionCsv(
    @CurrentUser() u: AuthUser,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @Query(new ZodPipe(subjectQuery)) q: z.infer<typeof subjectQuery>,
    @Res() res: Response,
  ) {
    sendCsv(res, await this.reports.sectionCsv(u, sectionId, q.subjectId));
  }

  @Get('course')
  course(@CurrentUser() u: AuthUser, @Query(new ZodPipe(courseReportQuery)) q: CourseReportQuery) {
    return this.reports.course(u, q);
  }

  @UseGuards(ExportLimitGuard)
  @Get('course/export.csv')
  async courseCsv(
    @CurrentUser() u: AuthUser,
    @Query(new ZodPipe(courseReportQuery)) q: CourseReportQuery,
    @Res() res: Response,
  ) {
    sendCsv(res, await this.reports.courseCsv(u, q));
  }

  @Post('warn')
  @HttpCode(200)
  warn(@CurrentUser() u: AuthUser, @Body(new ZodPipe(warnSchema)) body: WarnInput) {
    return this.reports.warn(u, body);
  }
}
