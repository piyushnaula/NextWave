import { ReasonCode, RecordStatus } from './enums';

/** Evidence stored on an attendance record, used to explain the decision in plain words. */
export interface ReasonEvidence {
  status: RecordStatus;
  reasonCodes: readonly string[];
  totalMinutes?: number | null;
  meetingMinutes?: number | null;
  presenceAnswered?: boolean | null;
  note?: string | null;
  decidedBy?: string;
}

const r = (n: number | null | undefined) => (n == null ? '?' : String(Math.round(n)));
const STATUS_WORD: Partial<Record<RecordStatus, string>> = { PRESENT: 'present', ABSENT: 'absent', EXCUSED: 'excused' };

/** Teacher review list copy (ReviewAttendance "long" form). */
export function teacherReason(e: ReasonEvidence): string {
  const codes = new Set(e.reasonCodes);
  if (e.decidedBy === 'TEACHER' && e.note && !codes.has(ReasonCode.ROLL_CALL) && !codes.has(ReasonCode.CSV_IMPORT))
    return `Changed by teacher · “${e.note}”`;
  if (codes.has(ReasonCode.MANUAL_ADD)) return `Added by hand${e.note ? ` · “${e.note}”` : ''}`;
  if (codes.has(ReasonCode.ROLL_CALL))
    return `Marked ${STATUS_WORD[e.status] ?? e.status.toLowerCase()} in roll call${e.note ? ` · “${e.note}”` : ''}`;
  if (codes.has(ReasonCode.CSV_IMPORT))
    return `Imported as ${STATUS_WORD[e.status] ?? e.status.toLowerCase()} from CSV${e.note ? ` · “${e.note}”` : ''}`;
  if (codes.has(ReasonCode.NO_SHOW)) return 'Never joined the meeting.';
  if (codes.has(ReasonCode.NO_CHECK_RESPONSE))
    return `In the call at the check but did not tap “I’m here”.`;
  if (codes.has(ReasonCode.RECONNECTING))
    return `Reconnecting at snapshot · here ${r(e.totalMinutes)} of ${r(e.meetingMinutes)} min`;
  if (codes.has(ReasonCode.LATE_JOIN))
    return `Joined after the snapshot · here ${r(e.totalMinutes)} of ${r(e.meetingMinutes)} min`;
  if (codes.has(ReasonCode.LEFT_EARLY))
    return `Left early · here ${r(e.totalMinutes)} of ${r(e.meetingMinutes)} min`;
  if (codes.has(ReasonCode.SHORT_STAY))
    return `Short stay · here ${r(e.totalMinutes)} of ${r(e.meetingMinutes)} min`;
  if (e.status === RecordStatus.PRESENT && e.totalMinutes != null && e.meetingMinutes != null)
    return `In call ${r(e.totalMinutes)} of ${r(e.meetingMinutes)} min${e.presenceAnswered ? ' · answered check' : ''}`;
  if (e.status === RecordStatus.EXCUSED) return e.note ? `Excused · “${e.note}”` : 'Excused';
  if (e.decidedBy === 'APPEAL') return 'Appeal accepted';
  return '—';
}

/** Student-facing "Why" column (MyAttendance / StudentHome). */
export function studentReason(e: ReasonEvidence): string {
  const codes = new Set(e.reasonCodes);
  if (e.decidedBy === 'APPEAL') return 'Appeal accepted by teacher';
  if (e.decidedBy === 'TEACHER' && e.note && !codes.has(ReasonCode.ROLL_CALL) && !codes.has(ReasonCode.CSV_IMPORT))
    return `Teacher note: “${e.note}”`;
  if (codes.has(ReasonCode.ROLL_CALL)) return `Marked ${STATUS_WORD[e.status] ?? ''} by your teacher in roll call${e.note ? ` · “${e.note}”` : ''}`;
  if (codes.has(ReasonCode.CSV_IMPORT)) return `Marked ${STATUS_WORD[e.status] ?? ''} by your teacher (imported list)${e.note ? ` · “${e.note}”` : ''}`;
  if (codes.has(ReasonCode.MANUAL_ADD)) return `Added by your teacher${e.note ? ` · “${e.note}”` : ''}`;
  if (codes.has(ReasonCode.NO_SHOW)) return 'Did not join the meeting';
  if (codes.has(ReasonCode.NO_CHECK_RESPONSE)) return 'Did not answer the presence check';
  if (codes.has(ReasonCode.LATE_JOIN)) return `Joined after attendance was taken · ${r(e.totalMinutes)} of ${r(e.meetingMinutes)} min`;
  if (codes.has(ReasonCode.LEFT_EARLY) || codes.has(ReasonCode.SHORT_STAY) || codes.has(ReasonCode.RECONNECTING))
    return `${r(e.totalMinutes)} of ${r(e.meetingMinutes)} min in the call`;
  if (e.status === RecordStatus.PRESENT && e.totalMinutes != null && e.meetingMinutes != null)
    return `${r(e.totalMinutes)} of ${r(e.meetingMinutes)} min · ${e.presenceAnswered ? 'said “I’m here”' : 'in the call'}`;
  if (e.status === RecordStatus.EXCUSED) return e.note ?? 'Excused';
  return '—';
}

/** Teacher note presets (ReviewAttendance select). */
export const TEACHER_NOTE_PRESETS = [
  'Saw student in class',
  'Came late',
  'Not in class',
  'Medical / approved leave',
  'On official duty',
] as const;

/** Student appeal reasons (MyAttendance appeal form). */
export const APPEAL_REASONS = {
  MARKED_WRONG: 'I was in class but marked absent',
  LATE: 'I came late but attended',
  MEDICAL: 'Medical / approved leave',
  NETWORK: 'Network problem (online class)',
  OTHER: 'Something else',
} as const;
export type AppealReasonCode = keyof typeof APPEAL_REASONS;

export const STATUS_LABEL: Record<RecordStatus, string> = {
  NOT_MARKED: 'waiting',
  PRESENT: 'present',
  REVIEW: 'review',
  ABSENT: 'absent',
  EXCUSED: 'excused',
};
