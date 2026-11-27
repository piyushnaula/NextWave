import { z } from 'zod';
import { APPEAL_REASONS, AppealReasonCode } from '../reasons';
import { uuid } from './common';

/** How a class's attendance was taken. */
export type AttendanceModeName = 'ROLL_CALL' | 'CSV_IMPORT' | 'MEETING';

// ── appeals ──

/** Reason presets from MyAttendance ("Raise an appeal"), defined in `reasons.ts`. */
export const APPEAL_REASON_KEYS = Object.keys(APPEAL_REASONS) as [
  AppealReasonCode,
  ...AppealReasonCode[],
];

export const createAppealSchema = z.object({
  sessionId: uuid,
  reasonCode: z.enum(APPEAL_REASON_KEYS),
  details: z.string().trim().min(5, 'Tell the teacher a little more.').max(500),
});
export type CreateAppealInput = z.infer<typeof createAppealSchema>;

export const decideAppealSchema = z.object({
  decision: z.enum(['ACCEPT', 'REJECT']),
  reply: z.string().trim().min(3, 'Write a reply first — the student will see it.').max(500),
});
export type DecideAppealInput = z.infer<typeof decideAppealSchema>;

export const appealsQuerySchema = z.object({ view: z.enum(['open', 'decided']).default('open') });

export interface AppealCard {
  id: string;
  student: { id: string; name: string; enrollmentId: string | null };
  session: {
    id: string;
    subject: string;
    date: string;
    mode: AttendanceModeName;
    recordStatus: string;
  };
  reasonCode: AppealReasonCode;
  reason: string;
  details: string;
  status: 'OPEN' | 'ACCEPTED' | 'REJECTED';
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  reply: string | null;
  /** System evidence, one plain sentence per line (server-built). */
  evidence: string[];
}

export interface MyAppeal {
  id: string;
  sessionId: string;
  title: string;
  status: 'OPEN' | 'ACCEPTED' | 'REJECTED';
  details: string;
  reply: string | null;
  decidedBy: string | null;
  createdAt: string;
}

// ── student attendance ──

export const periodSchema = z.enum(['week', 'month', 'semester']);

export interface SubjectSummary {
  subjectId: string;
  name: string;
  shortName: string;
  teacher: string | null;
  present: number;
  total: number;
  percent: number;
  below: boolean;
  classesNeeded: number;
  canMiss: number;
}

export interface MyRecord {
  sessionId: string;
  at: string;
  subject: string;
  mode: AttendanceModeName;
  status: 'PRESENT' | 'REVIEW' | 'ABSENT' | 'EXCUSED' | 'NOT_MARKED';
  reason: string;
  appeal: 'NONE' | 'CAN' | 'OPEN' | 'ACCEPTED' | 'REJECTED';
}

export interface MyAttendance {
  limit: number;
  summary: {
    percent: number;
    present: number;
    total: number;
    review: number;
    absent: number;
    excused: number;
    excusedNote: string | null;
    openAppeals: number;
    below: boolean;
  };
  subjects: SubjectSummary[];
  records: MyRecord[];
  appeals: MyAppeal[];
}

export interface StudentDashboard {
  period: 'week' | 'month' | 'semester';
  limit: number;
  stats: {
    percent: number;
    /** Points vs last month (this month's % − last month's %), null without data. */
    trend: number | null;
    classes: number;
    present: number;
    review: number;
    unread: number;
    chatsWithUnread: number;
    mustAck: number;
    mustAckTitle: string | null;
    openAppeals: number;
  };
  subjects: SubjectSummary[];
  today: {
    date: string;
    slots: {
      start: string;
      end: string;
      subject: string;
      place: string;
      teacher: string;
      /** JOIN → online class live now (meeting id); LATER; DONE. */
      status: 'JOIN' | 'LATER' | 'DONE';
      /** The student's mark once the teacher took attendance for this class today. */
      mark: 'PRESENT' | 'ABSENT' | 'EXCUSED' | 'REVIEW' | null;
      sessionId: string | null;
      meetingId: string | null;
    }[];
  };
  recent: MyRecord[];
  liveMeetingId: string | null;
}

// ── faculty ──

export interface FacultyDashboard {
  greetingName: string;
  limit: number;
  stats: {
    sessionsThisWeek: number;
    /** Classroom attendance this week: taken by roll call / imported from CSV. */
    rollCallThisWeek: number;
    csvThisWeek: number;
    meetingThisWeek: number;
    review: number;
    reviewSessions: number;
    openAppeals: number;
    oldestAppealH: number | null;
    belowLimit: number;
  };
  today: {
    start: string;
    end: string;
    kind: 'IN_PERSON' | 'ONLINE' | 'LAB';
    now: boolean;
    subject: string;
    subjectId: string;
    sectionId: string;
    sectionLabel: string;
    students: number;
    room: string | null;
    meetingId: string | null;
    /** Attendance already taken for this class today (the card links to it instead of "Take attendance"). */
    takenSessionId: string | null;
  }[];
  reviewQueue: {
    sessionId: string;
    studentId: string;
    name: string;
    enrollmentId: string | null;
    reason: string;
  }[];
  insights: { tone: 'warn' | 'info'; text: string }[];
  recent: {
    id: string;
    meetingId: string | null;
    opensAt: string;
    section: string;
    mode: AttendanceModeName;
    present: number;
    review: number;
    absent: number;
    timeTakenS: number | null;
    status: string;
  }[];
}

// ── reports ──

export const reportLimitSchema = z.coerce.number().int().min(60).max(90).multipleOf(5);

export const sectionReportQuery = z.object({ subjectId: uuid.optional() });

export interface TeachingAssignmentOption {
  sectionId: string;
  subjectId: string;
  label: string;
}

export interface SectionReport {
  assignment: TeachingAssignmentOption;
  limit: number;
  stats: { students: number; held: number; avg: number; below: number; openAppeals: number };
  /** A window of up to 12 classes this semester, oldest → newest (the newest 12 by default). */
  classes: { sessionId: string; at: string; mode: AttendanceModeName; status: string }[];
  /**
   * Where the class window sits: `offset` newest classes are skipped, `total` = classes held
   * this semester. Older classes exist when offset + size < total; newer when offset > 0.
   */
  classPage: { offset: number; size: number; total: number };
  rows: {
    studentId: string;
    name: string;
    enrollmentId: string | null;
    cells: ('P' | 'R' | 'A' | 'E' | null)[];
    present: number;
    total: number;
    percent: number;
    below: boolean;
  }[];
}

export const courseReportQuery = z.object({
  yearId: uuid.optional(),
  sectionId: uuid.optional(),
  subjectId: uuid.optional(),
  limit: reportLimitSchema.optional(),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export type CourseReportQuery = z.infer<typeof courseReportQuery>;

export interface CourseReport {
  /**
   * canWarn: "Warn all" may act on everything shown. False for a branch HOD looking at the whole
   * B.Tech (warnings stay within their own branch) and for faculty (they warn from My sections).
   */
  scope: { title: string; kind: 'COURSE' | 'ORG' | 'MINE'; canWarn: boolean };
  limit: number;
  filters: {
    years: { id: string; label: string }[];
    sections: { id: string; label: string; yearId: string }[];
    subjects: { id: string; label: string }[];
  };
  stats: {
    avg: number;
    avgDelta: number | null;
    below: number;
    students: number;
    sessionsFinal: number;
    reviewRate: number;
    editsPerSession: number;
  };
  weekly: {
    weeks: string[];
    series: { sectionId: string; label: string; points: (number | null)[] }[];
  };
  sections: {
    sectionId: string;
    label: string;
    students: number;
    avg: number;
    below: number;
    reviewRate: number;
  }[];
  belowList: {
    studentId: string;
    name: string;
    section: string;
    lowestSubject: string;
    percent: number;
    overallBelow: boolean;
    classesNeeded: number;
  }[];
  belowTotal: number;
}

export const warnSchema = z.object({
  sectionId: uuid.optional(),
  subjectId: uuid.optional(),
  yearId: uuid.optional(),
  limit: reportLimitSchema.optional(),
});
export type WarnInput = z.infer<typeof warnSchema>;
