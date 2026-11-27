import { DEFAULT_POLICY } from '@nextwave/shared';

/**
 * The policy values a session was created with (frozen on the session so a policy change only
 * affects new sessions — "Changes apply to new sessions"). Meeting rules, plus the CSV file name
 * for imported classes.
 */
export interface SessionPolicy {
  lowWarningPct: number;
  // meeting attendance
  presenceAnswerS: number;
  leftEarlyPct: number;
  shortStayMin: number;
  reconnectGraceS: number;
  /** Meeting sessions: class minutes the latest decision was based on ("here 28 of 33 min"). */
  classMinutes?: number;
  /** CSV imports: the uploaded file's name. */
  fileName?: string;
}

export function sessionPolicy(raw: unknown): SessionPolicy {
  const p = (raw ?? {}) as Partial<SessionPolicy>;
  return {
    lowWarningPct: p.lowWarningPct ?? DEFAULT_POLICY.attendance.lowWarningPct,
    presenceAnswerS: p.presenceAnswerS ?? DEFAULT_POLICY.meeting.presenceAnswerS,
    leftEarlyPct: p.leftEarlyPct ?? DEFAULT_POLICY.meeting.leftEarlyPct,
    shortStayMin: p.shortStayMin ?? DEFAULT_POLICY.meeting.shortStayMin,
    reconnectGraceS: p.reconnectGraceS ?? DEFAULT_POLICY.meeting.reconnectGraceS,
    ...(typeof p.classMinutes === 'number' ? { classMinutes: p.classMinutes } : {}),
    ...(typeof p.fileName === 'string' ? { fileName: p.fileName } : {}),
  };
}

export interface Counts {
  roster: number;
  present: number;
  review: number;
  absent: number;
  excused: number;
  waiting: number;
  /** everyone already decided (roster minus waiting) */
  responded: number;
}

