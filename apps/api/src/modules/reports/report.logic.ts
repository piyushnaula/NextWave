import { classesNeeded, isBelow, percent, Tally } from '@nextwave/shared';

/**
 * Pure report maths over per-(student, subject) tallies, shared by every report and dashboard so
 * "below the limit" means the same everywhere (06-ui-decisions #12, #17):
 * - a student is *below* when their overall % OR any single subject % is under the limit;
 * - PRESENT attends; REVIEW and ABSENT count as not attended; EXCUSED is left out (in the SQL).
 */

export interface TallyRow {
  studentId: string;
  subjectId: string;
  sectionId: string;
  present: number;
  total: number;
}

export type SubjectTally = Tally & { percent: number; below: boolean; classesNeeded: number };

export interface StudentSummary {
  studentId: string;
  sectionId: string;
  overall: Tally & { percent: number; below: boolean };
  subjects: Map<string, SubjectTally>;
  /** Lowest subject by exact ratio (ties: more classes held first); null without classes. */
  lowest: ({ subjectId: string } & SubjectTally) | null;
  below: boolean;
}

/** a < b by exact ratio (cross-multiplied, no rounding); ties broken by more classes held. */
function lowerThan(a: Tally, b: Tally): boolean {
  const l = a.present * b.total;
  const r = b.present * a.total;
  return l < r || (l === r && a.total > b.total);
}

export function summarize(
  rows: readonly TallyRow[],
  limitPct: number,
): Map<string, StudentSummary> {
  const raw = new Map<string, { sectionId: string; subjects: Map<string, Tally> }>();
  for (const r of rows) {
    const s = raw.get(r.studentId) ?? {
      sectionId: r.sectionId,
      subjects: new Map<string, Tally>(),
    };
    const t = s.subjects.get(r.subjectId) ?? { present: 0, total: 0 };
    s.subjects.set(r.subjectId, { present: t.present + r.present, total: t.total + r.total });
    raw.set(r.studentId, s);
  }
  const out = new Map<string, StudentSummary>();
  for (const [studentId, s] of raw) {
    const subjects = new Map<string, SubjectTally>();
    const overall: Tally = { present: 0, total: 0 };
    let lowest: StudentSummary['lowest'] = null;
    for (const [subjectId, t] of s.subjects) {
      const st: SubjectTally = {
        ...t,
        percent: percent(t),
        below: isBelow(t, limitPct),
        classesNeeded: classesNeeded(t, limitPct),
      };
      subjects.set(subjectId, st);
      overall.present += t.present;
      overall.total += t.total;
      if (t.total && (!lowest || lowerThan(t, lowest))) lowest = { subjectId, ...st };
    }
    const overallOut = { ...overall, percent: percent(overall), below: isBelow(overall, limitPct) };
    out.set(studentId, {
      studentId,
      sectionId: s.sectionId,
      overall: overallOut,
      subjects,
      lowest,
      below: overallOut.below || [...subjects.values()].some((t) => t.below),
    });
  }
  return out;
}

/** Mean of per-student percentages (students with at least one class), rounded. */
export function meanPercent(students: Iterable<StudentSummary>): number {
  let n = 0;
  let sum = 0;
  for (const s of students) {
    if (!s.overall.total) continue;
    n++;
    sum += (s.overall.present / s.overall.total) * 100;
  }
  return n ? Math.round(sum / n) : 0;
}

/** Below-limit list, lowest first: by the lowest subject's exact ratio, then name. */
export function belowList<T extends { name: string }>(
  students: Iterable<StudentSummary>,
  info: (id: string) => T,
): (StudentSummary & T)[] {
  return [...students]
    .filter((s) => s.below && s.lowest)
    .map((s) => ({ ...s, ...info(s.studentId) }))
    .sort((a, b) =>
      lowerThan(a.lowest!, b.lowest!)
        ? -1
        : lowerThan(b.lowest!, a.lowest!)
          ? 1
          : a.name.localeCompare(b.name),
    );
}

/**
 * Records whose system decision went to REVIEW keep these reason codes even after a teacher edit.
 * Only meeting attendance decides by itself; roll call and CSV marks are the teacher's own.
 */
export const REVIEW_REASONS = [
  'NO_CHECK_RESPONSE',
  'RECONNECTING',
  'LEFT_EARLY',
  'SHORT_STAY',
  'LATE_JOIN',
] as const;
