import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CreateRollCallInput,
  CSV_IMPORT_LIMITS,
  CsvImportPreview,
  ErrorCode,
  Ev,
  MarkStatus,
  ROLL_CALL_MAX_DAYS_BACK,
  RollCallRoster,
  RollCallRosterStudent,
} from '@nextwave/shared';
import Papa from 'papaparse';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { toCsv } from '../../common/csv';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgQueryService } from '../org/org-query.service';
import { formatDate } from './erp-csv';

const IST = 'Asia/Kolkata';
/** Client clocks run a little ahead sometimes; a class "now" must not be rejected as future. */
const CLOCK_SKEW_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

const STATUS_WORDS: Record<string, MarkStatus> = {
  p: 'PRESENT',
  present: 'PRESENT',
  a: 'ABSENT',
  absent: 'ABSENT',
  e: 'EXCUSED',
  excused: 'EXCUSED',
};

const dayLabel = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: IST });
const istDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: IST });

/**
 * Roll call and CSV import (docs/design/07-roll-call-attendance.md). Both end in one create
 * path: the teacher's marks for every roster student, saved as a REVIEW (or FINAL) session.
 */
@Injectable()
export class RollCallService {
  private readonly logger = new Logger(RollCallService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
    private readonly policies: PolicyService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Only the teacher assigned to this section + subject may record its classes. */
  private async assertTeaches(user: AuthUser, sectionId: string, subjectId: string) {
    const a = await this.prisma.teachingAssignment.findFirst({
      where: { teacherId: user.id, sectionId, subjectId, section: { archivedAt: null } },
      include: { subject: true },
    });
    if (!a) throw AppError.notFound('You do not teach this subject in this section.');
    const section = await this.org.sectionInfo(sectionId);
    if (!section) throw AppError.notFound('Section not found.');
    return { subject: a.subject, section };
  }

  private async rosterOf(sectionId: string): Promise<RollCallRosterStudent[]> {
    const members = await this.prisma.unitMember.findMany({
      where: { unitId: sectionId, memberRole: 'STUDENT', user: { status: 'ACTIVE' } },
      select: { user: { select: { id: true, name: true, enrollmentId: true } } },
      orderBy: { user: { name: 'asc' } },
    });
    return members.map((m) => m.user);
  }

  async roster(user: AuthUser, sectionId: string, subjectId: string): Promise<RollCallRoster> {
    const { subject, section } = await this.assertTeaches(user, sectionId, subjectId);
    const now = new Date();
    const [students, earlier] = await Promise.all([
      this.rosterOf(sectionId),
      this.prisma.attendanceSession.findMany({
        where: { sectionId, subjectId, opensAt: { gte: new Date(now.getTime() - DAY_MS) } },
        select: { id: true, opensAt: true, status: true, mode: true },
        orderBy: { opensAt: 'asc' },
      }),
    ]);
    const today = istDay(now);
    return {
      section: { id: section.id, label: section.label },
      subject: { id: subject.id, shortName: subject.shortName, name: subject.name },
      students,
      today: earlier
        .filter((s) => istDay(s.opensAt) === today)
        .map((s) => ({ id: s.id, at: s.opensAt.toISOString(), status: s.status, mode: s.mode })),
    };
  }

  /** The answer `create` gives, rebuilt for a session that already exists (repeated save). */
  private async savedResult(sessionId: string) {
    const s = await this.prisma.attendanceSession.findUniqueOrThrow({ where: { id: sessionId } });
    const by = await this.prisma.attendanceRecord.groupBy({ by: ['status'], where: { sessionId }, _count: { _all: true } });
    const n = (status: string) => by.find((x) => x.status === status)?._count._all ?? 0;
    return { id: s.id, status: s.status, counts: { roster: s.rosterCount, present: n('PRESENT'), absent: n('ABSENT'), excused: n('EXCUSED') } };
  }

  async create(user: AuthUser, input: CreateRollCallInput) {
    const { subject, section } = await this.assertTeaches(user, input.sectionId, input.subjectId);
    // Same save sent again (lost response, double click): hand back the class already recorded.
    if (input.requestId) {
      const done = await this.prisma.attendanceSession.findUnique({ where: { teacherId_requestId: { teacherId: user.id, requestId: input.requestId } }, select: { id: true } });
      if (done) return this.savedResult(done.id);
    }
    const now = new Date();
    const classAt = input.classAt ? new Date(input.classAt) : now;
    if (classAt.getTime() > now.getTime() + CLOCK_SKEW_MS)
      throw AppError.unprocessable(ErrorCode.VALIDATION, 'The class time cannot be in the future.');
    if (classAt.getTime() < now.getTime() - ROLL_CALL_MAX_DAYS_BACK * DAY_MS)
      throw AppError.unprocessable(
        ErrorCode.VALIDATION,
        `Classes older than ${ROLL_CALL_MAX_DAYS_BACK} days can only be added by an admin.`,
      );

    // Every active roster student exactly once: no strangers, no gaps, no duplicates.
    const roster = await this.rosterOf(input.sectionId);
    const onRoster = new Set(roster.map((s) => s.id));
    const seen = new Set<string>();
    const duplicates: string[] = [];
    const strangers: string[] = [];
    for (const m of input.marks) {
      if (seen.has(m.studentId)) duplicates.push(m.studentId);
      else if (!onRoster.has(m.studentId)) strangers.push(m.studentId);
      seen.add(m.studentId);
    }
    const missing = roster.filter((s) => !seen.has(s.id));
    if (duplicates.length || strangers.length || missing.length)
      throw AppError.unprocessable(
        ErrorCode.VALIDATION,
        missing.length
          ? `Mark every student in the section (${missing.length} not marked).`
          : 'Some marks are for students who are not in this section, or are listed twice.',
        { duplicates, strangers, missing: missing.map((s) => s.id) },
      );

    const policy = await this.policies.get(user.orgId);
    const fileName = input.source === 'CSV_IMPORT' ? (input.fileName ?? 'import.csv') : undefined;
    const final = input.finalize;
    const tally = { PRESENT: 0, ABSENT: 0, EXCUSED: 0 };
    for (const m of input.marks) tally[m.status]++;

    let session: { id: string; status: string };
    try {
      session = await this.saveSession(user, input, { classAt, now, final, fileName, rosterCount: roster.length, lowWarningPct: policy.attendance.lowWarningPct, tally, subjectName: subject.shortName, sectionName: section.name });
    } catch (err) {
      // Two identical saves in flight: the unique (teacher, requestId) index lets one through.
      if (input.requestId && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const done = await this.prisma.attendanceSession.findUnique({ where: { teacherId_requestId: { teacherId: user.id, requestId: input.requestId } }, select: { id: true } });
        if (done) return this.savedResult(done.id);
      }
      throw err;
    }

    const absent = input.marks.filter((m) => m.status === 'ABSENT').map((m) => m.studentId);
    // The class is saved at this point. A failed alert must not turn the save into an error,
    // or the teacher would save again.
    await this.notifications
      .notify({
        userIds: absent,
        category: 'ATTENDANCE',
        kind: 'attendance_absent',
        title: `Marked absent in ${subject.shortName} · ${dayLabel(classAt)}`,
        body: `Think this is wrong? Appeal from My attendance within ${ROLL_CALL_MAX_DAYS_BACK} days.`,
        link: '/attendance/me',
        pref: 'attendanceOpen',
        tag: `attendance-${session.id}`,
      })
      .catch((e: Error) => this.logger.warn(`absent alerts for ${session.id} failed: ${e.message}`));
    this.realtime.toUser(user.id, Ev.badgesUpdate, {});
    return { id: session.id, status: session.status, counts: { roster: roster.length, present: tally.PRESENT, absent: tally.ABSENT, excused: tally.EXCUSED } };
  }

  private saveSession(
    user: AuthUser,
    input: CreateRollCallInput,
    c: { classAt: Date; now: Date; final: boolean; fileName?: string; rosterCount: number; lowWarningPct: number; tally: { PRESENT: number; ABSENT: number; EXCUSED: number }; subjectName: string; sectionName: string },
  ) {
    const { classAt, now, final, fileName, tally } = c;
    return this.prisma.$transaction(async (tx) => {
      const s = await tx.attendanceSession.create({
        data: {
          sectionId: input.sectionId,
          subjectId: input.subjectId,
          requestId: input.requestId ?? null,
          teacherId: user.id,
          mode: input.source,
          opensAt: classAt,
          closesAt: classAt,
          closedAt: now,
          status: final ? 'FINAL' : 'REVIEW',
          finalizedAt: final ? now : null,
          finalizedBy: final ? user.id : null,
          policy: { lowWarningPct: c.lowWarningPct, ...(fileName ? { fileName } : {}) },
          rosterCount: c.rosterCount,
        },
      });
      await tx.attendanceRecord.createMany({
        data: input.marks.map((m) => ({
          sessionId: s.id,
          studentId: m.studentId,
          status: m.status,
          decidedBy: 'TEACHER' as const,
          reasonCodes: [input.source],
          note: m.note || null,
          updatedBy: user.id,
        })),
      });
      const how = input.source === 'CSV_IMPORT' ? `CSV import (${fileName})` : 'roll call';
      await this.audit.log(
        {
          actorId: user.id,
          action: input.source === 'CSV_IMPORT' ? 'attendance.csv_import' : 'attendance.roll_call',
          entityType: 'attendance_session',
          entityId: s.id,
          summary: `${c.subjectName} · ${c.sectionName} · ${formatDate(classAt, 'DD/MM/YYYY')} — ${how}: ${tally.PRESENT} present, ${tally.ABSENT} absent, ${tally.EXCUSED} excused${final ? ', saved as final' : ''}`,
        },
        tx,
      );
      return s;
    });
  }

  /**
   * Parses and matches an uploaded file against the roster; nothing is saved. Confirming sends
   * the marks to `create` with source CSV_IMPORT, so both paths share one set of rules.
   */
  async csvPreview(user: AuthUser, sectionId: string, subjectId: string, fileName: string, content: string): Promise<CsvImportPreview> {
    await this.assertTeaches(user, sectionId, subjectId);
    const parsed = Papa.parse<Record<string, string>>(content.replace(/^﻿/, ''), {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.trim().toLowerCase(),
    });
    const headers = parsed.meta.fields ?? [];
    const absentCols = ['enrollment_id', 'status'].filter((c) => !headers.includes(c));
    if (absentCols.length)
      throw AppError.badRequest(ErrorCode.VALIDATION, `The file needs a header row with: enrollment_id, status (missing ${absentCols.join(', ')}).`);
    if (parsed.data.length > CSV_IMPORT_LIMITS.maxRows)
      throw AppError.badRequest(ErrorCode.VALIDATION, `At most ${CSV_IMPORT_LIMITS.maxRows} rows per file.`);

    const roster = await this.rosterOf(sectionId);
    const byEnrollment = new Map(roster.filter((s) => s.enrollmentId).map((s) => [s.enrollmentId!.toLowerCase(), s]));
    const marks: CsvImportPreview['marks'] = [];
    const problems: CsvImportPreview['problems'] = [];
    const taken = new Set<string>();
    parsed.data.forEach((r, i) => {
      const row = i + 2; // header is row 1
      const enrollment = (r.enrollment_id ?? '').trim();
      const rawStatus = (r.status ?? '').trim();
      const note = (r.note ?? '').trim().slice(0, 200) || null;
      if (!enrollment) return problems.push({ row, value: '', problem: 'Missing enrollment ID' });
      const status = STATUS_WORDS[rawStatus.toLowerCase()];
      if (!status) return problems.push({ row, value: rawStatus, problem: 'Status must be P, A or E' });
      const student = byEnrollment.get(enrollment.toLowerCase());
      if (!student) return problems.push({ row, value: enrollment, problem: 'Not in this section' });
      if (taken.has(student.id)) return problems.push({ row, value: enrollment, problem: 'Listed twice (first row kept)' });
      taken.add(student.id);
      marks.push({
        studentId: student.id,
        name: student.name,
        enrollmentId: student.enrollmentId,
        status,
        // An excused mark always carries a note (same rule as roll call and review edits).
        note: note ?? (status === 'EXCUSED' ? 'Excused (CSV import)' : null),
        row,
      });
    });
    return {
      fileName,
      rows: parsed.data.length,
      marks,
      missing: roster.filter((s) => !taken.has(s.id)),
      problems,
    };
  }

  /** The section's roster with everyone `P`: the teacher changes the absent ones and uploads it. */
  async template(user: AuthUser, sectionId: string, subjectId: string) {
    const { subject, section } = await this.assertTeaches(user, sectionId, subjectId);
    const roster = await this.rosterOf(sectionId);
    return {
      filename: `attendance-${subject.shortName}-${section.course}-${section.year}-${section.letter}.csv`,
      csv: toCsv(
        ['enrollment_id', 'name', 'status', 'note'],
        roster.filter((s) => s.enrollmentId).map((s) => [s.enrollmentId, s.name, 'P', '']),
      ),
    };
  }
}
