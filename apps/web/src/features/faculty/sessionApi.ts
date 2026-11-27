import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';

export type AttendanceMode = 'ROLL_CALL' | 'CSV_IMPORT' | 'MEETING';

export interface SessionRecord {
  studentId: string;
  name: string;
  enrollmentId: string | null;
  status: 'NOT_MARKED' | 'PRESENT' | 'REVIEW' | 'ABSENT' | 'EXCUSED';
  decidedBy: 'SYSTEM' | 'TEACHER' | 'APPEAL' | 'ADMIN';
  reasonCodes: string[];
  note: string | null;
  reason: string;
}

export interface SessionView {
  id: string;
  mode: AttendanceMode;
  status: 'REVIEW' | 'FINAL' | 'UNLOCKED';
  subject: { id: string; name: string; shortName: string };
  section: { id: string; label: string; name: string; letter: string; year: string };
  teacher: { id: string; name: string };
  /** CSV imports: the file the marks came from. */
  fileName: string | null;
  opensAt: string;
  closesAt: string;
  closedAt: string | null;
  finalizedAt: string | null;
  finalizedBy: string | null;
  unlockReason: string | null;
  serverNow: string;
  counts: { roster: number; present: number; review: number; absent: number; excused: number; waiting: number; responded: number };
  stats: {
    roster: number;
    edits: number;
    presentBySystem: number;
    presentByTeacher: number;
  };
  records: SessionRecord[];
  audit: { at: string; time: string; action: string; summary: string; note: string | null; actor: string }[];
}

/** GET /attendance/teaching: what the teacher may take attendance for, and today's slot (prefill). */
export interface Teaching {
  sections: {
    id: string;
    label: string;
    name: string;
    students: number;
    subjects: { id: string; name: string; shortName: string }[];
  }[];
  suggestion: { sectionId: string; subjectId: string; roomName: string | null; startTime: string } | null;
}

export function useSessionView(id: string | undefined) {
  return useQuery({ queryKey: ['att', 'session', id], queryFn: () => api<SessionView>(`/attendance/sessions/${id}`), enabled: !!id });
}

export const modeLabel = (v: { mode: AttendanceMode | string }) =>
  v.mode === 'MEETING' ? 'Meeting' : v.mode === 'CSV_IMPORT' ? 'CSV import' : 'Roll call';
