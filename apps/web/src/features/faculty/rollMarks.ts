import type { MarkStatus } from '@nextwave/shared';

/**
 * Roll-call marks kept apart from the roster they were made for.
 *
 * The roster is server data and can change while the teacher is marking (a student is approved
 * into the section, or leaves it). The marks map is the teacher's work and is never rebuilt
 * from the roster. Everything shown or sent is derived as "current roster × marks":
 *   - a student with no mark yet counts as the default (Present for a roll call),
 *   - a mark for a student who left is ignored (the server rejects marks for non-members),
 *   - nobody else's mark is touched.
 */
export interface Mark {
  status: MarkStatus;
  note: string;
}

export type SaveMarks = { studentId: string; status: MarkStatus; note?: string }[];

const fresh = (status: MarkStatus): Mark => ({ status, note: '' });

/** The mark of one student; a student the teacher has not touched has the default. */
export function markOf(marks: ReadonlyMap<string, Mark>, studentId: string, fallback: MarkStatus = 'PRESENT'): Mark {
  return marks.get(studentId) ?? fresh(fallback);
}

/** New map with one student's mark changed. Works for a student who was not in the map. */
export function patchMark(marks: ReadonlyMap<string, Mark>, studentId: string, patch: Partial<Mark>, fallback: MarkStatus = 'PRESENT'): Map<string, Mark> {
  return new Map(marks).set(studentId, { ...markOf(marks, studentId, fallback), ...patch });
}

/** Present / absent / excused over the current roster (not over the map). */
export function countMarks(studentIds: readonly string[], marks: ReadonlyMap<string, Mark>, fallback: MarkStatus = 'PRESENT'): Record<MarkStatus, number> {
  const counts: Record<MarkStatus, number> = { PRESENT: 0, ABSENT: 0, EXCUSED: 0 };
  for (const id of studentIds) counts[markOf(marks, id, fallback).status]++;
  return counts;
}

/** Excused students on the current roster who still have no reason. */
export function missingNotes(studentIds: readonly string[], marks: ReadonlyMap<string, Mark>, fallback: MarkStatus = 'PRESENT'): number {
  return studentIds.filter((id) => {
    const m = markOf(marks, id, fallback);
    return m.status === 'EXCUSED' && !m.note.trim();
  }).length;
}

/**
 * The body for POST /attendance/roll-calls: every student on the current roster exactly once,
 * in roster order — which is what the server requires ("no strangers, no gaps, no duplicates").
 */
export function rosterPayload(studentIds: readonly string[], marks: ReadonlyMap<string, Mark>, fallback: MarkStatus = 'PRESENT'): SaveMarks {
  const seen = new Set<string>();
  const out: SaveMarks = [];
  for (const studentId of studentIds) {
    if (seen.has(studentId)) continue;
    seen.add(studentId);
    const m = markOf(marks, studentId, fallback);
    const note = m.note.trim();
    out.push({ studentId, status: m.status, ...(note ? { note } : {}) });
  }
  return out;
}
