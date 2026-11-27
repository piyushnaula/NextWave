import { Injectable } from '@nestjs/common';
import { canMiss, classesNeeded, percent } from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { TallyRow } from './report.logic';

export interface SubjectTally {
  subjectId: string;
  name: string;
  shortName: string;
  present: number;
  total: number;
  percent: number;
  below: boolean;
  classesNeeded: number;
  canMiss: number;
}

/**
 * Attendance percentages, computed in SQL with the same rules as `@nextwave/shared` attendance-math:
 * only closed sessions count; PRESENT counts as attended; EXCUSED leaves the denominator;
 * REVIEW and ABSENT count as not attended.
 */
@Injectable()
export class StatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
  ) {}

  async studentSubjects(
    studentId: string,
    orgId: string,
    opts: { from?: Date; to?: Date } = {},
  ): Promise<{
    subjects: SubjectTally[];
    overall: { present: number; total: number; percent: number };
  }> {
    const limit = (await this.policies.get(orgId)).attendance.lowWarningPct;
    const from = opts.from ?? new Date(0);
    const to = opts.to ?? new Date('2999-01-01');
    const rows = await this.prisma.$queryRaw<
      { subject_id: string; name: string; short_name: string; present: bigint; total: bigint }[]
    >`
      SELECT s.id AS subject_id, s.name, s.short_name,
             COUNT(*) FILTER (WHERE r.status = 'PRESENT') AS present,
             COUNT(*) FILTER (WHERE r.status IN ('PRESENT','REVIEW','ABSENT')) AS total
      FROM attendance_records r
      JOIN attendance_sessions a ON a.id = r.session_id
      JOIN subjects s ON s.id = a.subject_id
      WHERE r.student_id = ${studentId}::uuid AND r.is_guest = false
        AND a.opens_at >= ${from} AND a.opens_at < ${to}
      GROUP BY s.id, s.name, s.short_name
      ORDER BY s.name`;
    const subjects = rows.map((r) => {
      const t = { present: Number(r.present), total: Number(r.total) };
      return {
        subjectId: r.subject_id,
        name: r.name,
        shortName: r.short_name,
        ...t,
        percent: percent(t),
        below: t.total > 0 && t.present * 100 < limit * t.total,
        classesNeeded: classesNeeded(t, limit),
        canMiss: canMiss(t, limit),
      };
    });
    const overall = subjects.reduce(
      (acc, s) => ({ present: acc.present + s.present, total: acc.total + s.total }),
      { present: 0, total: 0 },
    );
    return { subjects, overall: { ...overall, percent: percent(overall) } };
  }

  /**
   * Per-(student, subject, section) tallies for a scope. `final` limits to finalized sessions
   * (course reports: "Only finalized sessions count"); otherwise every closed session counts and
   * REVIEW stays "not present" until decided (student views, section registers).
   */
  async tallies(opts: {
    sectionIds: string[];
    subjectId?: string;
    studentId?: string;
    final?: boolean;
    from: Date;
    to: Date;
  }): Promise<TallyRow[]> {
    if (!opts.sectionIds.length && !opts.studentId) return [];
    const statusCond = opts.final ? Prisma.sql`a.status = 'FINAL'` : Prisma.sql`TRUE`;
    const sectionCond = opts.sectionIds.length
      ? Prisma.sql`AND a.section_id = ANY(${opts.sectionIds}::uuid[])`
      : Prisma.empty;
    const subjectCond = opts.subjectId
      ? Prisma.sql`AND a.subject_id = ${opts.subjectId}::uuid`
      : Prisma.empty;
    const studentCond = opts.studentId
      ? Prisma.sql`AND r.student_id = ${opts.studentId}::uuid`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      {
        student_id: string;
        subject_id: string;
        section_id: string;
        present: bigint;
        total: bigint;
      }[]
    >`
      SELECT r.student_id, a.subject_id, a.section_id,
             COUNT(*) FILTER (WHERE r.status = 'PRESENT') AS present,
             COUNT(*) FILTER (WHERE r.status IN ('PRESENT','REVIEW','ABSENT')) AS total
      FROM attendance_records r
      JOIN attendance_sessions a ON a.id = r.session_id
      WHERE ${statusCond} AND r.is_guest = false AND a.opens_at >= ${opts.from} AND a.opens_at < ${opts.to}
        ${sectionCond} ${subjectCond} ${studentCond}
      GROUP BY r.student_id, a.subject_id, a.section_id`;
    return rows.map((r) => ({
      studentId: r.student_id,
      subjectId: r.subject_id,
      sectionId: r.section_id,
      present: Number(r.present),
      total: Number(r.total),
    }));
  }
}
