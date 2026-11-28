import { z } from 'zod';

const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(80);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.');

// ── org tree ──
export const createUnitSchema = z.object({
  parentId: uuid,
  name,
  shortName: z.string().trim().min(1).max(30).optional(),
  /** Needed only under a course, which can hold sub-courses or years (design 08). Inferred otherwise. */
  type: z.enum(['COURSE', 'YEAR', 'SECTION']).optional(),
});
export const updateUnitSchema = z
  .object({ name: name.optional(), shortName: z.string().trim().min(1).max(30).optional(), parentId: uuid.optional() })
  .refine((v) => v.name || v.shortName || v.parentId, 'Nothing to change.');

export const subjectSchema = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9-]+$/, 'Letters, numbers and dashes only.'),
  name: z.string().trim().min(2).max(100),
  shortName: z.string().trim().min(1).max(30),
});

export const assignTeacherSchema = z.object({ teacherId: uuid, subjectId: uuid });

export const timetableSlotSchema = z
  .object({
    subjectId: uuid,
    teacherId: uuid,
    days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    startTime: hhmm,
    endTime: hhmm,
    mode: z.enum(['IN_PERSON', 'ONLINE', 'LAB']),
    roomName: z.string().trim().max(60).optional(),
  })
  .refine((v) => v.startTime < v.endTime, { message: 'End time must be after start time.', path: ['endTime'] });

// ── people ──
/**
 * Sign-up approvals are for students only (design 09): staff never sign up, an admin creates
 * their account. `role` stays in the body so an old client sending a staff role gets a clear 400.
 */
export const approvalDecisionSchema = z.discriminatedUnion('decision', [
  z.object({
    decision: z.literal('APPROVE'),
    role: z.literal('STUDENT', { errorMap: () => ({ message: 'Only students are approved here. Create staff accounts under Users › Add staff.' }) }).default('STUDENT'),
    sectionId: uuid.nullable().optional(),
  }),
  z.object({ decision: z.literal('REJECT'), reason: z.string().trim().max(300).optional() }),
]);

/** The service refuses a role on the other side of the student/staff line (ROLE_CATEGORY_LOCKED). */
export const updateUserSchema = z
  .object({
    role: z.enum(['STUDENT', 'FACULTY', 'HEAD', 'ADMIN']).optional(),
    sectionId: uuid.nullable().optional(),
    courseId: uuid.nullable().optional(),
  })
  .refine((v) => v.role !== undefined || v.sectionId !== undefined || v.courseId !== undefined, 'Nothing to change.');

/** Admin creates a staff account; the server generates the temporary password. */
export const createStaffSchema = z.object({
  name: z.string().trim().min(2, 'Enter the full name.').max(100),
  role: z.enum(['FACULTY', 'HEAD', 'ADMIN']),
  /** Left out → generated from the name (first.last@domain). */
  email: z.string().trim().toLowerCase().email('Enter a valid email.').max(254).optional(),
  /** Required for a head: the course they run. */
  courseId: uuid.nullable().optional(),
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

/** Returned once by create-staff and by "new temporary password". The password is never stored in clear. */
export interface StaffCredentials {
  id: string;
  name: string;
  email: string;
  role: 'FACULTY' | 'HEAD' | 'ADMIN';
  temporaryPassword: string;
  /** ISO time after which the temporary password stops working. */
  expiresAt: string;
}

export const blockUserSchema = z.object({ reason: z.string().trim().min(3, 'Add a reason.').max(300) });

export const resolveFlagSchema = z.object({ resolution: z.enum(['USE_EMAIL', 'USE_ROSTER', 'DISMISS']) });

export const usersQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  role: z.enum(['STUDENT', 'FACULTY', 'HEAD', 'ADMIN']).optional(),
  status: z.enum(['PENDING', 'ACTIVE', 'BLOCKED']).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

// ── audit ──
export const AUDIT_ACTION_GROUPS = {
  attendance: ['attendance.record.update', 'attendance.record.add'],
  finalize: ['attendance.finalize', 'attendance.unlock'],
  role: ['user.role', 'user.approve', 'user.reject', 'user.block', 'user.unblock', 'user.section', 'user.staff.create', 'user.temp_password'],
  roster: ['roster.import', 'roster.undo'],
  canvas: ['canvas.clear', 'canvas.undo_clear', 'canvas.restore'],
} as const;
export type AuditActionGroup = keyof typeof AUDIT_ACTION_GROUPS;

export const auditQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  action: z.enum(['all', 'attendance', 'finalize', 'role', 'roster', 'canvas']).default('all'),
  range: z.enum(['today', '7d', '30d', 'all']).default('7d'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const featureFlagsUpdateSchema = z.record(z.enum(['chat', 'canvas', 'meeting_attendance', 'push']), z.boolean());

export const unlockSessionSchema = z.object({ reason: z.string().trim().min(5, 'Add a reason to unlock.').max(300) });

// ── roster import ──
export const ROSTER_COLUMNS = ['email', 'name', 'enrollment_id', 'role', 'course', 'year', 'section', 'subject'] as const;
export type RosterRowStatus = 'valid' | 'invalid' | 'duplicate' | 'mismatch';
export interface RosterPreviewRow {
  row: number;
  status: RosterRowStatus;
  email: string;
  name: string;
  role: string;
  unit: string;
  notes: string;
}
export interface RosterTotals {
  rows: number;
  valid: number;
  invalid: number;
  duplicates: number;
  mismatch: number;
  importable: number;
}

// ── teacher teaching profile (Admin › Users › teacher) ──
/** The teacher's branches (courses) and the subjects they can teach. */
export const teachingProfileSchema = z.object({
  courseIds: z.array(uuid).max(20),
  subjectIds: z.array(uuid).max(80),
});
/** One subject in one or more sections (all inside the teacher's branches). */
export const teachingAssignSchema = z.object({
  subjectId: uuid,
  sectionIds: z.array(uuid).min(1, 'Pick at least one section.').max(30),
});

export interface TeachingSubject {
  id: string;
  code: string;
  shortName: string;
  name: string;
}
export interface TeachingCourseOption {
  id: string;
  name: string;
  years: { id: string; name: string; sections: { id: string; name: string }[] }[];
}
export interface TeacherTeaching {
  teacher: { id: string; name: string; role: string; status: string };
  courses: { id: string; name: string }[];
  subjects: TeachingSubject[];
  assignments: {
    id: string;
    sectionId: string;
    /** Nearest course of the section. */
    courseId: string | null;
    /** Nearest course and every course above it; a branch on any of them covers the class. */
    courseIds: string[];
    /** "B.Tech · 2023 · B" */
    section: string;
    subject: TeachingSubject;
  }[];
  options: { courses: TeachingCourseOption[]; subjects: TeachingSubject[] };
}
