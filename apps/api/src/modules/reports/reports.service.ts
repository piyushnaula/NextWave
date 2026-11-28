import { Inject, Injectable } from '@nestjs/common';
import {
  courseChainLabel,
  CourseReport,
  CourseReportQuery,
  ErrorCode,
  periodStart,
  previousMonth,
  SectionReport,
  TeachingAssignmentOption,
  WarnInput,
} from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import Redis from 'ioredis';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { CsvFile, toCsv } from '../../common/csv';
import { RateLimitService } from '../../common/rate-limit.service';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { REDIS } from '../../redis/redis.module';
import { formatDate } from '../attendance/erp-csv';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgQueryService } from '../org/org-query.service';
import {
  belowList,
  meanPercent,
  REVIEW_REASONS,
  StudentSummary,
  summarize,
  TallyRow,
} from './report.logic';
import { StatsService } from './stats.service';

const LAST_CLASSES = 12;
const WEEKS = 8;
const SERIES_MAX = 6;
const BELOW_PAGE = 20;
const WARN_DEDUPE_S = 24 * 3600;
const BADGE_CACHE_S = 300;
const DAY_MS = 86_400_000;

type Unit = { id: string; parentId: string | null; type: string; name: string; shortName: string };
interface Scope {
  kind: 'COURSE' | 'ORG' | 'MINE';
  title: string;
  sectionIds: string[];
  /** Faculty: only their own (section, subject) pairs. */
  pairs: Set<string> | null;
}
const pairKey = (sectionId: string, subjectId: string) => `${sectionId}:${subjectId}`;
const cellOf = (status: string | undefined): 'P' | 'R' | 'A' | 'E' | null =>
  status === 'PRESENT'
    ? 'P'
    : status === 'REVIEW'
      ? 'R'
      : status === 'ABSENT'
        ? 'A'
        : status === 'EXCUSED'
          ? 'E'
          : null;

/**
 * Section registers ("My sections") and course reports. Role scope is applied first and every
 * filter only narrows it (06 #21): faculty — their own teaching assignments; head — every section
 * of the courses they head; admin — the whole org. Course reports count finalized sessions only.
 */
const WARNS_PER_HOUR = 20;

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: StatsService,
    private readonly policies: PolicyService,
    private readonly org: OrgQueryService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly rate: RateLimitService,
  ) {}

  private async units(orgId: string): Promise<Map<string, Unit>> {
    return new Map(((await this.org.orgUnits(orgId)) as Unit[]).map((u) => [u.id, u]));
  }
  /** "2023 · B" */
  private sectionLabel(units: Map<string, Unit>, id: string) {
    const s = units.get(id);
    const y = s?.parentId ? units.get(s.parentId) : undefined;
    return `${y?.shortName ?? ''} · ${s?.shortName ?? ''}`;
  }

  // ── My sections (teaching assignment registers) ──

  async assignments(user: AuthUser): Promise<TeachingAssignmentOption[]> {
    const [rows, units] = await Promise.all([
      this.prisma.teachingAssignment.findMany({
        where: { teacherId: user.id, section: { archivedAt: null } },
        include: { subject: true },
      }),
      this.units(user.orgId),
    ]);
    return rows
      .map((a) => ({
        sectionId: a.sectionId,
        subjectId: a.subjectId,
        label: `${this.sectionLabel(units, a.sectionId)} · ${a.subject.shortName}`,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  /** Teacher of this (section, subject), head of its course, or admin. Everyone else: 404. */
  private async assertRegisterAccess(user: AuthUser, sectionId: string, subjectId: string) {
    const section = await this.prisma.orgUnit.findFirst({
      where: { id: sectionId, orgId: user.orgId, type: 'SECTION' },
    });
    if (!section) throw AppError.notFound('Section not found.');
    if (user.role === 'ADMIN') return;
    if (await this.org.teaches(user.id, sectionId, subjectId)) return;
    if (await this.org.isHeadOfSection(user.id, user.role, sectionId))
      return;
    throw AppError.notFound('Section not found.');
  }

  async sectionReport(
    user: AuthUser,
    sectionId: string,
    subjectId: string,
    /** Newest classes to skip for the cell grid (paging back through the semester). */
    classOffset = 0,
  ): Promise<SectionReport> {
    await this.assertRegisterAccess(user, sectionId, subjectId);
    const limit = (await this.policies.get(user.orgId)).attendance.lowWarningPct;
    const from = periodStart('semester', new Date());
    const [sessions, studentIds, subject, units] = await Promise.all([
      this.prisma.attendanceSession.findMany({
        where: { sectionId, subjectId, opensAt: { gte: from } },
        orderBy: { opensAt: 'asc' },
        select: { id: true, opensAt: true, mode: true, status: true },
      }),
      this.org.sectionStudentIds(sectionId),
      this.prisma.subject.findUniqueOrThrow({ where: { id: subjectId } }),
      this.units(user.orgId),
    ]);
    const sessionIds = sessions.map((s) => s.id);
    const [records, students, openAppeals] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { sessionId: { in: sessionIds }, isGuest: false },
        select: { sessionId: true, studentId: true, status: true },
      }),
      this.prisma.user.findMany({
        where: { id: { in: studentIds } },
        select: { id: true, name: true, enrollmentId: true },
      }),
      this.prisma.attendanceAppeal.count({
        where: { sessionId: { in: sessionIds }, status: 'OPEN' },
      }),
    ]);
    const byStudent = new Map<string, Map<string, string>>();
    for (const r of records)
      byStudent.set(
        r.studentId,
        (byStudent.get(r.studentId) ?? new Map()).set(r.sessionId, r.status),
      );
    const tallyRows: TallyRow[] = students.map((s) => {
      const st = [...(byStudent.get(s.id)?.values() ?? [])];
      return {
        studentId: s.id,
        subjectId,
        sectionId,
        present: st.filter((x) => x === 'PRESENT').length,
        total: st.filter((x) => x === 'PRESENT' || x === 'REVIEW' || x === 'ABSENT').length,
      };
    });
    const summary = summarize(tallyRows, limit);
    // The cell grid shows one window of classes; totals and the sort always use the semester.
    // An offset past the start clamps to the oldest full window.
    const offset = Math.max(0, Math.min(classOffset, sessions.length - LAST_CLASSES));
    const end = sessions.length - offset;
    const last = sessions.slice(Math.max(0, end - LAST_CLASSES), end);
    const rows = students
      .map((s) => {
        const t = summary.get(s.id)!;
        return {
          studentId: s.id,
          name: s.name,
          enrollmentId: s.enrollmentId,
          cells: last.map((c) => cellOf(byStudent.get(s.id)?.get(c.id))),
          present: t.overall.present,
          total: t.overall.total,
          percent: t.overall.percent,
          below: t.overall.below,
        };
      })
      // Lowest first by exact ratio; students without classes last.
      .sort(
        (a, b) =>
          (a.total && b.total ? a.present * b.total - b.present * a.total : b.total - a.total) ||
          a.name.localeCompare(b.name),
      );
    return {
      assignment: {
        sectionId,
        subjectId,
        label: `${this.sectionLabel(units, sectionId)} · ${subject.shortName}`,
      },
      limit,
      stats: {
        students: students.length,
        held: sessions.length,
        avg: meanPercent(summary.values()),
        below: rows.filter((r) => r.below).length,
        openAppeals,
      },
      classes: last.map((c) => ({
        sessionId: c.id,
        at: c.opensAt.toISOString(),
        mode: c.mode,
        status: c.status,
      })),
      classPage: { offset, size: LAST_CLASSES, total: sessions.length },
      rows,
    };
  }

  async sectionCsv(user: AuthUser, sectionId: string, subjectId: string): Promise<CsvFile> {
    const r = await this.sectionReport(user, sectionId, subjectId);
    const csv = toCsv(
      ['enrollment_id', 'name', 'held', 'present', 'percent', 'below_limit'],
      r.rows.map((x) => [
        x.enrollmentId ?? '',
        x.name,
        x.total,
        x.present,
        x.percent,
        x.below ? 'yes' : 'no',
      ]),
    );
    return {
      filename: `register_${r.assignment.label.replace(/\W+/g, '-').toLowerCase()}_${formatDate(new Date(), 'YYYY-MM-DD')}.csv`,
      csv,
    };
  }

  // ── course reports ──

  /**
   * `wide` (course report view / CSV only): a branch HOD sees every course above their branch too
   * (the whole B.Tech, design 08). Actions (warn, badges) use the narrow scope: their own branch.
   */
  private async scope(user: AuthUser, wide = false): Promise<Scope> {
    if (user.role === 'ADMIN') {
      const ids = (
        await this.prisma.orgUnit.findMany({
          where: { orgId: user.orgId, type: 'SECTION', archivedAt: null },
          select: { id: true },
        })
      ).map((u) => u.id);
      return { kind: 'ORG', title: 'Every course, year and section', sectionIds: ids, pairs: null };
    }
    if (user.role === 'HEAD') {
      const headed = await this.org.headedCourseIds(user.id);
      const courses = wide ? await this.org.headedCoursesWithAncestors(user.id) : headed;
      const ids = [...new Set((await Promise.all(courses.map((c) => this.org.sectionsUnder(c)))).flat())];
      // Title: the outermost courses in scope ("B.Tech (all branches)"), not every branch inside.
      const rows = await this.prisma.orgUnit.findMany({
        where: { id: { in: courses } },
        select: { id: true, name: true, parentId: true },
      });
      const inScope = new Set(rows.map((r) => r.id));
      const names = rows
        .filter((r) => !r.parentId || !inScope.has(r.parentId))
        .map((r) => (headed.includes(r.id) ? r.name : `${r.name} (all branches)`));
      return {
        kind: 'COURSE',
        title: names.join(', ') || 'Your course',
        sectionIds: ids,
        pairs: null,
      };
    }
    const assignments = await this.prisma.teachingAssignment.findMany({
      where: { teacherId: user.id },
    });
    return {
      kind: 'MINE',
      title: 'Your sections and subjects',
      sectionIds: [...new Set(assignments.map((a) => a.sectionId))],
      pairs: new Set(assignments.map((a) => pairKey(a.sectionId, a.subjectId))),
    };
  }

  /** Narrows the role scope by the filters; a filter outside the scope is a 404, never a widening. */
  private async narrow(
    user: AuthUser,
    q: Pick<CourseReportQuery, 'yearId' | 'sectionId'>,
    scope: Scope,
    units: Map<string, Unit>,
  ) {
    let ids = scope.sectionIds;
    if (q.yearId) ids = ids.filter((id) => units.get(id)?.parentId === q.yearId);
    if (q.sectionId) {
      if (!scope.sectionIds.includes(q.sectionId)) throw AppError.notFound('Section not found.');
      ids = ids.filter((id) => id === q.sectionId);
    }
    return ids;
  }

  private inPairs(scope: Scope) {
    return (r: { sectionId: string; subjectId: string }) =>
      !scope.pairs || scope.pairs.has(pairKey(r.sectionId, r.subjectId));
  }

  private async summaryFor(
    scope: Scope,
    sectionIds: string[],
    subjectId: string | undefined,
    limit: number,
    from: Date,
    to: Date,
  ) {
    const rows = (
      await this.stats.tallies({ sectionIds, subjectId, final: true, from, to })
    ).filter(this.inPairs(scope));
    return summarize(rows, limit);
  }

  async course(user: AuthUser, q: CourseReportQuery): Promise<CourseReport> {
    const policyLimit = (await this.policies.get(user.orgId)).attendance.lowWarningPct;
    const limit = q.limit ?? policyLimit;
    const now = new Date();
    const semester = periodStart('semester', now);
    const month = periodStart('month', now);
    const prev = previousMonth(now);
    const [scope, actionScope, units] = await Promise.all([this.scope(user, true), this.scope(user), this.units(user.orgId)]);
    const sectionIds = await this.narrow(user, q, scope, units);
    // "Warn all" only when everything on screen is in the HOD's own branch (warn uses the narrow scope).
    const canWarn = scope.kind !== 'MINE' && sectionIds.every((id) => actionScope.sectionIds.includes(id));

    const [summary, thisMonth, lastMonth, roster] = await Promise.all([
      this.summaryFor(scope, sectionIds, q.subjectId, limit, semester, now),
      this.summaryFor(scope, sectionIds, q.subjectId, limit, month, now),
      this.summaryFor(scope, sectionIds, q.subjectId, limit, prev.from, prev.to),
      this.prisma.unitMember.findMany({
        where: { unitId: { in: sectionIds }, memberRole: 'STUDENT', user: { status: 'ACTIVE' } },
        select: { userId: true, unitId: true },
      }),
    ]);

    // Finalized sessions in scope this semester (for operational metrics).
    const sessions = (
      await this.prisma.attendanceSession.findMany({
        where: {
          sectionId: { in: sectionIds },
          status: 'FINAL',
          opensAt: { gte: semester },
          ...(q.subjectId ? { subjectId: q.subjectId } : {}),
        },
        select: {
          id: true,
          sectionId: true,
          subjectId: true,
          mode: true,
          opensAt: true,
          closedAt: true,
        },
      })
    ).filter(this.inPairs(scope));
    const ids = sessions.map((s) => s.id);
    const monthSessions = sessions.filter((s) => s.opensAt >= month);
    const [reviewed, recordCount, edits, perSection] = await Promise.all([
      this.prisma.attendanceRecord.count({
        where: {
          sessionId: { in: ids },
          isGuest: false,
          reasonCodes: { hasSome: [...REVIEW_REASONS] },
        },
      }),
      this.prisma.attendanceRecord.count({ where: { sessionId: { in: ids }, isGuest: false } }),
      this.prisma.auditLog.count({
        where: {
          entityType: 'attendance_session',
          entityId: { in: ids },
          action: 'attendance.record.update',
        },
      }),
      this.prisma.attendanceRecord.groupBy({
        by: ['sessionId'],
        where: {
          sessionId: { in: ids },
          isGuest: false,
          reasonCodes: { hasSome: [...REVIEW_REASONS] },
        },
        _count: { _all: true },
      }),
    ]);
    const lastAvg = meanPercent(lastMonth.values());
    const hasMonths =
      [...thisMonth.values()].some((s) => s.overall.total) &&
      [...lastMonth.values()].some((s) => s.overall.total);

    // Weekly series: pooled % per section per IST week (last 8 weeks).
    const weekStart = periodStart('week', now);
    const weeks = Array.from(
      { length: WEEKS },
      (_, i) => new Date(weekStart.getTime() - (WEEKS - 1 - i) * 7 * DAY_MS),
    );
    const seriesSections = [...sectionIds]
      .sort((a, b) => this.sectionLabel(units, a).localeCompare(this.sectionLabel(units, b)))
      .slice(0, SERIES_MAX);
    const weekly = await this.prisma.$queryRaw<
      { section_id: string; subject_id: string; wk: Date; present: bigint; total: bigint }[]
    >`
      SELECT a.section_id, a.subject_id, date_trunc('week', a.opens_at AT TIME ZONE 'Asia/Kolkata') AS wk,
             COUNT(*) FILTER (WHERE r.status = 'PRESENT') AS present,
             COUNT(*) FILTER (WHERE r.status IN ('PRESENT','REVIEW','ABSENT')) AS total
      FROM attendance_records r JOIN attendance_sessions a ON a.id = r.session_id
      WHERE a.status = 'FINAL' AND r.is_guest = false AND a.opens_at >= ${weeks[0]!}
        AND a.section_id = ANY(${seriesSections}::uuid[])
        ${q.subjectId ? Prisma.sql`AND a.subject_id = ${q.subjectId}::uuid` : Prisma.empty}
      GROUP BY 1, 2, 3`;
    const series = seriesSections.map((sid) => ({
      sectionId: sid,
      label: this.sectionLabel(units, sid),
      points: weeks.map((w) => {
        // `wk` is an IST wall-clock timestamp (no zone) that arrives as if UTC: its UTC date is the
        // IST Monday; `w` is the instant of IST midnight, whose IST date is the same Monday.
        const key = formatDate(w, 'YYYY-MM-DD');
        const cells = weekly.filter(
          (x) =>
            x.section_id === sid &&
            x.wk.toISOString().slice(0, 10) === key &&
            this.inPairs(scope)({ sectionId: x.section_id, subjectId: x.subject_id }),
        );
        const p = cells.reduce((n, x) => n + Number(x.present), 0);
        const t = cells.reduce((n, x) => n + Number(x.total), 0);
        return t ? Math.round((p / t) * 100) : null;
      }),
    }));

    // Sections table.
    const rosterBySection = new Map<string, number>();
    for (const m of roster) rosterBySection.set(m.unitId, (rosterBySection.get(m.unitId) ?? 0) + 1);
    const sessionSection = new Map(sessions.map((s) => [s.id, s.sectionId]));
    const recordsBySection = await this.prisma.attendanceRecord.groupBy({
      by: ['sessionId'],
      where: { sessionId: { in: ids }, isGuest: false },
      _count: { _all: true },
    });
    const sectionsTable = sectionIds
      .map((sid) => {
        const students = [...summary.values()].filter((s) => s.sectionId === sid);
        const total = recordsBySection
          .filter((r) => sessionSection.get(r.sessionId) === sid)
          .reduce((n, r) => n + r._count._all, 0);
        const rev = perSection
          .filter((r) => sessionSection.get(r.sessionId) === sid)
          .reduce((n, r) => n + r._count._all, 0);
        return {
          sectionId: sid,
          label: this.sectionLabel(units, sid),
          students: rosterBySection.get(sid) ?? 0,
          avg: meanPercent(students),
          below: students.filter((s) => s.below).length,
          reviewRate: total ? Math.round((rev / total) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label));

    // Below list (lowest first), paginated.
    const below = await this.belowRows(summary, units);
    const subjects = await this.prisma.subject.findMany({
      where: { teaching: { some: { sectionId: { in: scope.sectionIds } } } },
      select: { id: true, shortName: true },
      orderBy: { shortName: 'asc' },
    });
    const yearIds = [
      ...new Set(
        scope.sectionIds.map((id) => units.get(id)?.parentId).filter((x): x is string => !!x),
      ),
    ];
    // Several courses in scope (an HOD of B.Tech, the admin): "2023" alone is ambiguous, so years
    // and sections carry their course ("ECE · 2023", "ECE · 2023 · B").
    const courseOfYear = (yearId: string) => units.get(units.get(yearId)?.parentId ?? '');
    const multiCourse = new Set(yearIds.map((y) => courseOfYear(y)?.id)).size > 1;
    const withCourse = (yearId: string, label: string) => (multiCourse ? `${courseChainLabel(courseOfYear(yearId)?.id ?? '', units) || '?'} · ${label}` : label);

    return {
      scope: { title: scope.title, kind: scope.kind, canWarn },
      limit,
      filters: {
        years: yearIds
          .map((id) => ({ id, label: withCourse(id, units.get(id)?.shortName ?? '') }))
          .sort((a, b) => a.label.localeCompare(b.label)),
        sections: scope.sectionIds
          .map((id) => ({
            id,
            label: withCourse(units.get(id)?.parentId ?? '', this.sectionLabel(units, id)),
            yearId: units.get(id)?.parentId ?? '',
          }))
          .sort((a, b) => a.label.localeCompare(b.label)),
        subjects: subjects
          .filter((s) => !scope.pairs || [...scope.pairs].some((p) => p.endsWith(`:${s.id}`)))
          .map((s) => ({ id: s.id, label: s.shortName })),
      },
      stats: {
        avg: meanPercent(summary.values()),
        avgDelta: hasMonths ? meanPercent(thisMonth.values()) - lastAvg : null,
        below: below.length,
        students: new Set(roster.map((r) => r.userId)).size,
        sessionsFinal: monthSessions.length,
        reviewRate: recordCount ? Math.round((reviewed / recordCount) * 1000) / 10 : 0,
        editsPerSession: ids.length ? Math.round((edits / ids.length) * 10) / 10 : 0,
      },
      weekly: { weeks: weeks.map((w) => formatDate(w, 'DD/MM/YYYY').slice(0, 5)), series },
      sections: sectionsTable,
      belowList: below.slice(q.offset, q.offset + BELOW_PAGE).map((b) => ({
        studentId: b.studentId,
        name: b.name,
        section: b.section,
        lowestSubject: b.lowestName,
        percent: b.lowest!.percent,
        overallBelow: b.overall.below,
        classesNeeded: b.lowest!.classesNeeded,
      })),
      belowTotal: below.length,
    };
  }

  private async belowRows(summary: Map<string, StudentSummary>, units: Map<string, Unit>) {
    const ids = [...summary.values()].filter((s) => s.below).map((s) => s.studentId);
    const [users, subjects] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      this.prisma.subject.findMany({ select: { id: true, shortName: true } }),
    ]);
    const name = new Map(users.map((u) => [u.id, u.name]));
    const subj = new Map(subjects.map((s) => [s.id, s.shortName]));
    return belowList(summary.values(), (id) => {
      const s = summary.get(id)!;
      return {
        name: name.get(id) ?? 'Student',
        section: this.sectionLabel(units, s.sectionId),
        lowestName: s.lowest ? (subj.get(s.lowest.subjectId) ?? '') : '',
      };
    });
  }

  async courseCsv(user: AuthUser, q: CourseReportQuery): Promise<CsvFile> {
    const limit = q.limit ?? (await this.policies.get(user.orgId)).attendance.lowWarningPct;
    const [scope, units] = await Promise.all([this.scope(user, true), this.units(user.orgId)]);
    const sectionIds = await this.narrow(user, q, scope, units);
    const summary = await this.summaryFor(
      scope,
      sectionIds,
      q.subjectId,
      limit,
      periodStart('semester', new Date()),
      new Date(),
    );
    const [users, subjects] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: [...summary.keys()] } },
        select: { id: true, name: true, enrollmentId: true },
      }),
      this.prisma.subject.findMany({ select: { id: true, shortName: true } }),
    ]);
    const user_ = new Map(users.map((u) => [u.id, u]));
    const subj = new Map(subjects.map((s) => [s.id, s.shortName]));
    const rows: (string | number)[][] = [];
    for (const s of [...summary.values()].sort((a, b) =>
      (user_.get(a.studentId)?.enrollmentId ?? '').localeCompare(
        user_.get(b.studentId)?.enrollmentId ?? '',
      ),
    )) {
      for (const [subjectId, t] of s.subjects)
        rows.push([
          user_.get(s.studentId)?.enrollmentId ?? '',
          user_.get(s.studentId)?.name ?? '',
          this.sectionLabel(units, s.sectionId),
          subj.get(subjectId) ?? '',
          t.total,
          t.present,
          t.percent,
          t.below ? 'yes' : 'no',
        ]);
    }
    return {
      filename: `course-report_${formatDate(new Date(), 'YYYY-MM-DD')}.csv`,
      csv: toCsv(
        [
          'enrollment_id',
          'name',
          'section',
          'subject',
          'held',
          'present',
          'percent',
          'below_limit',
        ],
        rows,
      ),
    };
  }

  // ── warn ──

  /**
   * Notifies every student below the limit in the caller's scope. The list is always recomputed
   * here (never taken from the client); each student is warned at most once per scope per day.
   */
  async warn(user: AuthUser, input: WarnInput): Promise<{ warned: number; skipped: number }> {
    // Each call recomputes a below-limit list; repeats within a day are deduplicated anyway.
    await this.rate.enforce(`reports:warn:${user.id}`, WARNS_PER_HOUR, 3600, 'You have sent many warnings in the last hour. Try again later.');
    const limit = input.limit ?? (await this.policies.get(user.orgId)).attendance.lowWarningPct;
    let targets: { studentId: string; subject: string; percent: number; needs: number }[];
    let scopeKey: string;
    // Faculty, or anyone warning from their own register: that section + subject (closed sessions).
    // Head / admin from the course report: the course scope with its filters (finalized sessions).
    const fromRegister =
      user.role === 'FACULTY' ||
      (!!input.sectionId &&
        !!input.subjectId &&
        (await this.org.teaches(user.id, input.sectionId, input.subjectId)));
    if (fromRegister) {
      if (!input.sectionId || !input.subjectId)
        throw AppError.unprocessable(
          ErrorCode.VALIDATION,
          'Pick one of your sections and subjects.',
        );
      const r = await this.sectionReport(user, input.sectionId, input.subjectId);
      const subject = r.assignment.label.split(' · ').at(-1) ?? '';
      // Chosen with the limit used in the message (a custom limit used to pick by the policy
      // limit and then tell a student above it to "attend the next 0 classes").
      targets = r.rows
        .filter((x) => x.total > 0 && x.present * 100 < limit * x.total)
        .map((x) => ({
          studentId: x.studentId,
          subject,
          percent: x.percent,
          needs: this.needs(x.present, x.total, limit),
        }));
      scopeKey = `${input.sectionId}:${input.subjectId}`;
    } else {
      const [scope, units] = await Promise.all([this.scope(user), this.units(user.orgId)]);
      const sectionIds = await this.narrow(user, input, scope, units);
      const summary = await this.summaryFor(
        scope,
        sectionIds,
        input.subjectId,
        limit,
        periodStart('semester', new Date()),
        new Date(),
      );
      const subjects = new Map(
        (await this.prisma.subject.findMany({ select: { id: true, shortName: true } })).map((s) => [
          s.id,
          s.shortName,
        ]),
      );
      targets = [...summary.values()]
        .filter((s) => s.below && s.lowest)
        .map((s) => ({
          studentId: s.studentId,
          subject: subjects.get(s.lowest!.subjectId) ?? '',
          percent: s.lowest!.percent,
          needs: s.lowest!.classesNeeded,
        }));
      scopeKey = `${input.yearId ?? '-'}:${input.sectionId ?? '-'}:${input.subjectId ?? '-'}`;
    }

    let warned = 0;
    for (const t of targets) {
      const fresh = await this.redis.set(
        `warn:${user.id}:${scopeKey}:${t.studentId}`,
        '1',
        'EX',
        WARN_DEDUPE_S,
        'NX',
      );
      if (!fresh) continue;
      warned++;
      await this.notifications.notify({
        userIds: [t.studentId],
        category: 'ATTENDANCE',
        kind: 'low_attendance',
        title: `${t.subject} attendance is ${t.percent}%`,
        body: `The limit is ${limit}%. Attend the next ${t.needs} class${t.needs === 1 ? '' : 'es'} to get back above it.`,
        link: '/attendance/me',
        badge: { label: 'below limit', tone: 'bad' },
        pref: 'lowAttendance',
      });
    }
    await this.audit.log({
      actorId: user.id,
      action: 'reports.warn',
      entityType: 'report',
      entityId: null,
      summary: `Warned ${warned} student${warned === 1 ? '' : 's'} below ${limit}%${targets.length > warned ? ` (${targets.length - warned} already warned today)` : ''}`,
    });
    return { warned, skipped: targets.length - warned };
  }

  private needs(present: number, total: number, limit: number) {
    if (!(present * 100 < limit * total)) return 0;
    return Math.ceil((limit * total - 100 * present) / (100 - limit));
  }

  /** Head nav badge: students below the policy limit in the course (cached 5 min). */
  async belowBadge(user: AuthUser): Promise<number> {
    if (user.role !== 'HEAD') return 0;
    const key = `badge:below:${user.id}`;
    const cached = await this.redis.get(key);
    if (cached != null) return Number(cached);
    const limit = (await this.policies.get(user.orgId)).attendance.lowWarningPct;
    const scope = await this.scope(user);
    const summary = await this.summaryFor(
      scope,
      scope.sectionIds,
      undefined,
      limit,
      periodStart('semester', new Date()),
      new Date(),
    );
    const n = [...summary.values()].filter((s) => s.below).length;
    await this.redis.set(key, String(n), 'EX', BADGE_CACHE_S);
    return n;
  }
}
