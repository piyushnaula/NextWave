import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  approvalDecisionSchema,
  assignTeacherSchema,
  auditQuerySchema,
  blockUserSchema,
  createStaffSchema,
  createUnitSchema,
  ErrorCode,
  featureFlagsUpdateSchema,
  policySchema,
  resolveFlagSchema,
  subjectSchema,
  timetableSlotSchema,
  updateUnitSchema,
  updateUserSchema,
  usersQuerySchema,
  teachingAssignSchema,
  teachingProfileSchema,
} from '@nextwave/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { OrgAdminService } from './org-admin.service';
import { PlatformAdminService } from './platform-admin.service';
import { RosterService } from './roster.service';
import { StaffAccountsService } from './staff-accounts.service';
import { TeachingAdminService } from './teaching-admin.service';
import { UsersAdminService } from './users-admin.service';
import { ExportLimitGuard } from '../../common/guards/export-limit.guard';

const flagTypeSchema = z.object({ type: z.enum(['ID_MISMATCH', 'ROSTER_DISPUTE']).default('ID_MISMATCH') });
const MAX_CSV_BYTES = 2 * 1024 * 1024;

/** Everything here is admin-only (deny by default at the class level). */
@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly orgAdmin: OrgAdminService,
    private readonly roster: RosterService,
    private readonly users: UsersAdminService,
    private readonly platform: PlatformAdminService,
    private readonly teaching: TeachingAdminService,
    private readonly staff: StaffAccountsService,
  ) {}

  @Get('stats')
  stats(@CurrentUser() u: AuthUser) {
    return this.users.stats(u.orgId);
  }

  // ───────── org tree ─────────
  @Get('units')
  tree(@CurrentUser() u: AuthUser, @Query('archived') archived?: string) {
    return this.orgAdmin.tree(u.orgId, archived === '1');
  }
  @Get('units/:id')
  unit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.orgAdmin.unitDetail(u.orgId, id);
  }
  @Post('units')
  createUnit(@CurrentUser() u: AuthUser, @Body(new ZodPipe(createUnitSchema)) body: z.infer<typeof createUnitSchema>) {
    return this.orgAdmin.create(u, body);
  }
  @Patch('units/:id')
  updateUnit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateUnitSchema)) body: z.infer<typeof updateUnitSchema>) {
    return this.orgAdmin.update(u, id, body);
  }
  @Post('units/:id/archive')
  @HttpCode(204)
  archive(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.orgAdmin.archive(u, id);
  }
  @Post('units/:id/teachers')
  @HttpCode(201)
  assign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(assignTeacherSchema)) body: z.infer<typeof assignTeacherSchema>) {
    return this.orgAdmin.assignTeacher(u, id, body);
  }
  @Delete('units/:id/teachers/:assignmentId')
  @HttpCode(204)
  unassign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('assignmentId', ParseUUIDPipe) aid: string) {
    return this.orgAdmin.removeAssignment(u, id, aid);
  }
  @Post('units/:id/timetable')
  @HttpCode(201)
  addSlots(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(timetableSlotSchema)) body: z.infer<typeof timetableSlotSchema>) {
    return this.orgAdmin.addSlots(u, id, body);
  }
  @Delete('units/:id/timetable/:slotId')
  @HttpCode(204)
  removeSlot(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('slotId', ParseUUIDPipe) slotId: string) {
    return this.orgAdmin.removeSlot(u, id, slotId);
  }
  @Get('faculty')
  faculty(@CurrentUser() u: AuthUser) {
    return this.orgAdmin.faculty(u.orgId);
  }
  @Get('subjects')
  subjects(@CurrentUser() u: AuthUser) {
    return this.orgAdmin.listSubjects(u.orgId);
  }
  @Post('subjects')
  createSubject(@CurrentUser() u: AuthUser, @Body(new ZodPipe(subjectSchema)) body: z.infer<typeof subjectSchema>) {
    return this.orgAdmin.createSubject(u, body);
  }

  // ───────── roster import ─────────
  @Get('roster/template.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="nextwave-roster-template.csv"')
  template() {
    return this.roster.template();
  }
  @Post('roster/validate')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_CSV_BYTES, files: 1 } }))
  validate(@CurrentUser() u: AuthUser, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw AppError.badRequest(ErrorCode.VALIDATION, 'Choose a CSV file.');
    if (!/\.csv$/i.test(file.originalname)) throw AppError.badRequest(ErrorCode.VALIDATION, 'Only .csv files are accepted.');
    return this.roster.validate(u, file.originalname, file.buffer.toString('utf8'));
  }
  @Get('roster/imports')
  imports() {
    return this.roster.list();
  }
  @Get('roster/imports/:id')
  importDetail(@Param('id', ParseUUIDPipe) id: string, @Query('filter') filter?: string) {
    return this.roster.get(id, filter === 'problems' ? 'problems' : 'all');
  }
  @Post('roster/imports/:id/commit')
  @HttpCode(202)
  commit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.roster.commit(u, id);
  }
  @Post('roster/imports/:id/undo')
  undo(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.roster.undoImport(u, id);
  }
  @UseGuards(ExportLimitGuard)
  @Get('roster/imports/:id/skipped.csv')
  async skipped(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const csv = await this.roster.skippedCsv(id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="skipped-rows.csv"');
    res.send(csv);
  }

  // ───────── people ─────────
  @Get('users')
  listUsers(@CurrentUser() u: AuthUser, @Query(new ZodPipe(usersQuerySchema)) q: z.infer<typeof usersQuerySchema>) {
    return this.users.list(u.orgId, q);
  }
  /**
   * Staff accounts (faculty, head, admin) are created here, never by sign-up. The response carries
   * the temporary password once; `no-store` keeps it out of any cache.
   */
  @Post('staff')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  createStaff(@CurrentUser() u: AuthUser, @Body(new ZodPipe(createStaffSchema)) body: z.infer<typeof createStaffSchema>) {
    return this.staff.create(u, body);
  }
  @Post('users/:id/temp-password')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  reissueTempPassword(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.staff.reissue(u, id);
  }
  @Get('users/:id')
  userDetail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.detail(u.orgId, id);
  }
  // Teaching profile (faculty / head): branches, can-teach subjects, classes.
  @Get('users/:id/teaching')
  teachingProfile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.teaching.get(u.orgId, id);
  }
  @Put('users/:id/teaching')
  setTeachingProfile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(teachingProfileSchema)) body: z.infer<typeof teachingProfileSchema>) {
    return this.teaching.setProfile(u, id, body);
  }
  @Post('users/:id/teaching/assignments')
  assignTeaching(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(teachingAssignSchema)) body: z.infer<typeof teachingAssignSchema>) {
    return this.teaching.assign(u, id, body);
  }
  @Delete('users/:id/teaching/assignments/:assignmentId')
  removeTeaching(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('assignmentId', ParseUUIDPipe) assignmentId: string) {
    return this.teaching.remove(u, id, assignmentId);
  }
  @Patch('users/:id')
  updateUser(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateUserSchema)) body: z.infer<typeof updateUserSchema>) {
    return this.users.update(u, id, body);
  }
  @Post('users/:id/block')
  @HttpCode(204)
  block(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(blockUserSchema)) body: z.infer<typeof blockUserSchema>) {
    return this.users.block(u, id, body.reason);
  }
  @Post('users/:id/unblock')
  @HttpCode(204)
  unblock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.unblock(u, id);
  }
  @Post('users/:id/logout-all')
  @HttpCode(204)
  logoutAll(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.signOutEverywhere(u, id);
  }
  @Get('approvals')
  approvals(@CurrentUser() u: AuthUser) {
    return this.users.pending(u.orgId);
  }
  @Post('approvals/:id')
  decide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(approvalDecisionSchema)) body: z.infer<typeof approvalDecisionSchema>) {
    return this.users.decide(u, id, body);
  }
  @Get('flags')
  flags(@CurrentUser() u: AuthUser, @Query(new ZodPipe(flagTypeSchema)) q: z.infer<typeof flagTypeSchema>) {
    return this.users.flags(u.orgId, q.type);
  }
  @Post('flags/:id/resolve')
  resolveFlag(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(resolveFlagSchema)) body: z.infer<typeof resolveFlagSchema>) {
    return this.users.resolveFlag(u, id, body.resolution);
  }

  // ───────── policies, flags, audit ─────────
  @Get('policies')
  policy(@CurrentUser() u: AuthUser) {
    return this.platform.getPolicy(u.orgId);
  }
  @Put('policies')
  savePolicy(@CurrentUser() u: AuthUser, @Body(new ZodPipe(policySchema)) body: z.infer<typeof policySchema>) {
    return this.platform.savePolicy(u, body);
  }
  @Post('policies/test-email')
  @HttpCode(200)
  testEmail(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ email: z.string().max(254) }))) body: { email: string }) {
    return this.platform.testEmail(u.orgId, body.email);
  }
  @Get('feature-flags')
  getFlags() {
    return this.platform.getFlags();
  }
  @Put('feature-flags')
  setFlags(@CurrentUser() u: AuthUser, @Body(new ZodPipe(featureFlagsUpdateSchema)) body: z.infer<typeof featureFlagsUpdateSchema>) {
    return this.platform.setFlags(u, body);
  }
  @Get('audit')
  audit(@Query(new ZodPipe(auditQuerySchema)) q: z.infer<typeof auditQuerySchema>) {
    return this.platform.auditList(q);
  }
  @UseGuards(ExportLimitGuard)
  @Get('audit/export.csv')
  async auditCsv(@Query(new ZodPipe(auditQuerySchema)) q: z.infer<typeof auditQuerySchema>, @Res() res: Response) {
    const csv = await this.platform.auditCsv(q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="audit-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  }
  @Get('data-keeping')
  dataKeeping(@CurrentUser() u: AuthUser) {
    return this.platform.dataKeeping(u.orgId);
  }
}
