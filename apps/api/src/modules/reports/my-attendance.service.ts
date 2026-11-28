import { Injectable } from '@nestjs/common';
import {
  MyAttendance,
  MyRecord,
  periodStart,
  studentReason,
  SubjectSummary,
} from '@nextwave/shared';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { CsvFile, toCsv } from '../../common/csv';
import { PrismaService } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { sessionPolicy } from '../attendance/attendance.types';
import { formatDate } from '../attendance/erp-csv';
import { AppealsService } from '../appeals/appeals.service';
import { OrgQueryService } from '../org/org-query.service';
import { summarize } from './report.logic';
import { StatsService } from './stats.service';

const RECORDS_MAX = 400;
const FAR_FUTURE = new Date('2999-01-01');

type RecordRow = Awaited<ReturnType<MyAttendanceService['rows']>>[number];

/**
 * A student's own attendance (MyAttendance, StudentHome): the current semester's records with
 * plain-language reasons, per-subject maths and appeal state. Only the caller's own data.
 */
@Injectable()
export class MyAttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: StatsService,
    private readonly policies: PolicyService,
    private readonly org: OrgQueryService,
    private readonly appeals: AppealsService,
  ) {}

  /** Closed-session records of mine since `from` (newest first). */
  rows(studentId: string, from: Date, take = RECORDS_MAX) {
    return this.prisma.attendanceRecord.findMany({
      where: {
        studentId,
        isGuest: false,
        // NOT_MARKED only exists while a meeting check is still deciding: nothing to show yet.
        status: { not: 'NOT_MARKED' },
        session: { opensAt: { gte: from } },
      },
      include: { session: { include: { subject: true } } },
      orderBy: { session: { opensAt: 'desc' } },
      take,
    });
  }

  /** How many of my records since `from` have each status (every record, not only the listed ones). */
  async statusCounts(studentId: string, from: Date): Promise<Record<string, number>> {
    const by = await this.prisma.attendanceRecord.groupBy({
      by: ['status'],
      where: { studentId, isGuest: false, status: { not: 'NOT_MARKED' }, session: { opensAt: { gte: from } } },
      _count: { _all: true },
    });
    return Object.fromEntries(by.map((x) => [x.status, x._count._all]));
  }

  /** Per-subject summaries (with the teacher of my section) for `from`…now. */
  async subjects(user: AuthUser, from: Date, to: Date = FAR_FUTURE): Promise<SubjectSummary[]> {
    const limit = (await this.policies.get(user.orgId)).attendance.lowWarningPct;
    const rows = await this.stats.tallies({ sectionIds: [], studentId: user.id, from, to });
    const mine = summarize(rows, limit).get(user.id);
    if (!mine) return [];
    const ids = [...mine.subjects.keys()];
    const [subjects, section] = await Promise.all([
      this.prisma.subject.findMany({ where: { id: { in: ids } } }),
      this.org.studentSection(user.id),
    ]);
    const teachers = section
      ? await this.prisma.teachingAssignment.findMany({
          where: { sectionId: section.id, subjectId: { in: ids } },
          include: { teacher: { select: { name: true } } },
        })
      : [];
    return subjects
      .map((s) => {
        const t = mine.subjects.get(s.id)!;
        return {
          subjectId: s.id,
          name: s.name,
          shortName: s.shortName,
          teacher: teachers.find((x) => x.subjectId === s.id)?.teacher.name ?? null,
          present: t.present,
          total: t.total,
          percent: t.percent,
          below: t.below,
          classesNeeded: t.classesNeeded,
          canMiss: Math.max(0, Math.floor((100 * t.present - limit * t.total) / limit)),
        };
      })
      .sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name));
  }

  /** Records → rows with reasons and appeal state. */
  async toRecords(user: AuthUser, rows: RecordRow[]): Promise<MyRecord[]> {
    const appeals = await this.prisma.attendanceAppeal.findMany({
      where: { studentId: user.id, sessionId: { in: rows.map((r) => r.sessionId) } },
      orderBy: { createdAt: 'desc' },
    });
    const latest = new Map<string, (typeof appeals)[number]>();
    for (const a of appeals) if (!latest.has(a.sessionId)) latest.set(a.sessionId, a);
    const windowMs = (await this.policies.get(user.orgId)).retention.appealWindowDays * 86_400_000;
    return rows.map((r) => {
      const s = r.session;
      const policy = sessionPolicy(s.policy);
      const a = latest.get(r.sessionId);
      const eligible =
        (r.status === 'REVIEW' || r.status === 'ABSENT') &&
        Date.now() - s.opensAt.getTime() <= windowMs;
      return {
        sessionId: r.sessionId,
        at: s.opensAt.toISOString(),
        subject: s.subject.shortName,
        mode: s.mode,
        status: r.status,
        reason: studentReason({
          status: r.status,
          reasonCodes: r.reasonCodes,
          totalMinutes: r.totalMinutes,
          meetingMinutes: policy.classMinutes ?? null,
          presenceAnswered: r.presenceCheck === 'ANSWERED',
          note: r.note,
          decidedBy: r.decidedBy,
        }),
        appeal: a ? a.status : eligible ? 'CAN' : 'NONE',
      };
    });
  }

  async me(user: AuthUser): Promise<MyAttendance> {
    const limit = (await this.policies.get(user.orgId)).attendance.lowWarningPct;
    const from = periodStart('semester', new Date());
    const [rows, subjects, appeals, counts] = await Promise.all([
      this.rows(user.id, from),
      this.subjects(user, from),
      this.appeals.mine(user),
      this.statusCounts(user.id, from),
    ]);
    // `rows` is capped for display; the percentage must count every class or it drifts away from
    // the per-subject table once a student passes the cap late in the semester.
    const count = (st: string) => counts[st] ?? 0;
    const present = count('PRESENT');
    const review = count('REVIEW');
    const absent = count('ABSENT');
    const total = present + review + absent;
    const excusedRow = rows.find((r) => r.status === 'EXCUSED');
    const percent = total ? Math.round((present / total) * 100) : 0;
    return {
      limit,
      summary: {
        percent,
        present,
        total,
        review,
        absent,
        excused: count('EXCUSED'),
        excusedNote: excusedRow?.note ?? null,
        openAppeals: appeals.filter((a) => a.status === 'OPEN').length,
        below: total > 0 && present * 100 < limit * total,
      },
      subjects,
      records: await this.toRecords(user, rows),
      appeals,
    };
  }

  async exportCsv(user: AuthUser): Promise<CsvFile> {
    const from = periodStart('semester', new Date());
    const [rows, me] = await Promise.all([
      this.rows(user.id, from, 5000),
      this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { enrollmentId: true },
      }),
    ]);
    const recs = await this.toRecords(user, rows);
    const csv = toCsv(
      ['date', 'time', 'subject', 'mode', 'status', 'reason', 'decided_by'],
      recs.map((r, i) => [
        formatDate(new Date(r.at), 'YYYY-MM-DD'),
        new Date(r.at).toLocaleTimeString('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'Asia/Kolkata',
        }),
        r.subject,
        r.mode === 'MEETING' ? 'meeting' : r.mode === 'CSV_IMPORT' ? 'csv import' : 'roll call',
        r.status.toLowerCase(),
        r.reason,
        rows[i]!.decidedBy.toLowerCase(),
      ]),
    );
    return {
      filename: `my-attendance_${me.enrollmentId ?? 'student'}_${formatDate(new Date(), 'YYYY-MM-DD')}.csv`,
      csv,
    };
  }
}
