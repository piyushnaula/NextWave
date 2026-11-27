import { z } from 'zod';
import { uuid } from './common';

/** "Take a snapshot" (MeetingTakeAttendance setup). Defaults come from Policies › Meeting attendance. */
export const takeAttendanceSchema = z.object({
  presenceCheck: z.boolean(),
  answerS: z.union([z.literal(30), z.literal(60), z.literal(90)]),
  leftEarlyPct: z.number().int().min(50).max(95),
  shortStayMin: z.number().int().min(5).max(120),
  showGuests: z.boolean().default(true),
});
export type TakeAttendanceInput = z.infer<typeof takeAttendanceSchema>;

export const presenceOkSchema = z.object({ meetingId: uuid, checkId: uuid });

/** Live state of one run (host modal), also the ack of "Take attendance now". */
export interface PresenceCheckState {
  checkId: string;
  sessionId: string;
  runNo: number;
  withCheck: boolean;
  answerS: number;
  startedAt: string;
  deadlineAt: string;
  decidedAt: string | null;
  serverNow: string;
  rosterCount: number;
  /** Roster students in the call (or reconnecting) at the snapshot. */
  inCall: number;
  answered: number;
  /** Roster students not in the call at the snapshot. */
  notInCall: number;
  /** Of those, how many never joined at all (→ absent). */
  neverJoined: number;
  guests: number;
  recent: string[];
}

/** What a prompted student needs (socket push and meeting:join ack). */
export interface PresencePrompt {
  meetingId: string;
  checkId: string;
  startedAt: string;
  deadlineAt: string;
  serverNow: string;
  answered: boolean;
}

export type MeetingAttendanceStatus = 'PRESENT' | 'REVIEW' | 'ABSENT' | 'EXCUSED' | 'NOT_MARKED';

export interface MeetingAttendanceRow {
  studentId: string;
  name: string;
  enrollmentId: string | null;
  /** Guests: their own section ("2023 · Section B"). */
  meta: string | null;
  status: MeetingAttendanceStatus | 'GUEST';
  decidedBy: string | null;
  reasonCodes: string[];
  reason: string;
  totalMinutes: number;
  /** Timeline segments as [startPct, endPct] of the class window. */
  segments: [number, number][];
  /** "I'm here" latency in seconds, null = no answer / not asked. */
  answeredInS: number | null;
  presenceCheck: 'ANSWERED' | 'MISSED' | 'NOT_ASKED';
  note: string | null;
}

export interface MeetingAttendanceView {
  meeting: { id: string; title: string; status: 'SCHEDULED' | 'LIVE' | 'ENDED'; startedAt: string | null; endedAt: string | null };
  session: { id: string; status: 'OPEN' | 'REVIEW' | 'FINAL' | 'UNLOCKED'; subject: string; section: string; finalizedAt: string | null } | null;
  check: PresenceCheckState | null;
  /** Thresholds actually used (chips + "Rules used" strip). */
  rules: { withCheck: boolean; answerS: number; leftEarlyPct: number; shortStayMin: number; shortStayBarMin: number; reconnectGraceS: number; showGuests: boolean } | null;
  window: { start: string; end: string; snapshotPct: number | null } | null;
  counts: { roster: number; present: number; review: number; absent: number; excused: number; guests: number };
  rows: MeetingAttendanceRow[];
  canEdit: boolean;
  /** Setup form defaults: Policies › Meeting attendance + the teacher's own "presence check" preference. */
  defaults: { presenceCheck: boolean; answerS: 30 | 60 | 90; leftEarlyPct: number; shortStayMin: number };
  /** Why attendance cannot be taken here (non-section meetings), else null. */
  unavailable: string | null;
}

export interface MeetingRecapStep {
  seq: number;
  label: string;
  show: string[];
  hide: string[];
}

export interface MeetingRecap {
  meeting: { id: string; title: string; endedAt: string | null; startedAt: string | null; accessLabel: string };
  isTeacher: boolean;
  replay: { elements: Record<string, unknown>[]; steps: MeetingRecapStep[]; truncated: boolean };
  pack: { posted: boolean; conversationTitle: string | null; title: string; highlights: string | null; autoPost: boolean };
  /** Teacher only. */
  glance: { present: number; roster: number; answered: number; drawers: number; undone: number; chatMessages: number; sessionId: string | null } | null;
}
