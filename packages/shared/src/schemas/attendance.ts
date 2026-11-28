import { z } from 'zod';

const uuid = z.string().uuid();

// ── roll call and CSV import (docs/design/07-roll-call-attendance.md) ──

/** How far back a class can be recorded by the teacher (older ones go through the admin). */
export const ROLL_CALL_MAX_DAYS_BACK = 14;
export const CSV_IMPORT_LIMITS = { maxBytes: 2 * 1024 * 1024, maxRows: 1000 } as const;

export const markStatusSchema = z.enum(['PRESENT', 'ABSENT', 'EXCUSED']);
export type MarkStatus = z.infer<typeof markStatusSchema>;

export const rollCallMarkSchema = z
  .object({
    studentId: uuid,
    status: markStatusSchema,
    note: z.string().trim().max(200).optional(),
  })
  .refine((m) => m.status !== 'EXCUSED' || !!m.note, { message: 'Add a short note for an excused student.', path: ['note'] });

/** One class: every roster student exactly once (checked by the server against the roster). */
export const createRollCallSchema = z.object({
  sectionId: uuid,
  subjectId: uuid,
  /** When the class took place; defaults to now. */
  classAt: z.string().datetime({ offset: true }).optional(),
  source: z.enum(['ROLL_CALL', 'CSV_IMPORT']).default('ROLL_CALL'),
  /**
   * Made once by the form (a UUID). Sending the same save again (retry after a lost response,
   * double click) returns the session already created instead of a second class.
   */
  requestId: uuid.optional(),
  /** The imported file's name (CSV only), kept on the session for the audit trail. */
  fileName: z.string().trim().max(120).optional(),
  marks: z.array(rollCallMarkSchema).min(1).max(CSV_IMPORT_LIMITS.maxRows),
  /** Lock straight away instead of leaving it for review. */
  finalize: z.boolean().default(false),
});
export type CreateRollCallInput = z.infer<typeof createRollCallSchema>;

export const rosterQuerySchema = z.object({ sectionId: uuid, subjectId: uuid });

export interface RollCallRosterStudent {
  id: string;
  name: string;
  enrollmentId: string | null;
}
export interface RollCallRoster {
  section: { id: string; label: string };
  subject: { id: string; shortName: string; name: string };
  students: RollCallRosterStudent[];
  /** Roll calls already taken for this section + subject today (the UI warns before a second one). */
  today: { id: string; at: string; status: string; mode: string }[];
}

/** What the server made of an uploaded file; confirming sends `marks` to the create endpoint. */
export interface CsvImportPreview {
  fileName: string;
  rows: number;
  marks: { studentId: string; name: string; enrollmentId: string | null; status: MarkStatus; note: string | null; row: number }[];
  /** Roster students not in the file (the teacher chooses Absent or Present for them). */
  missing: RollCallRosterStudent[];
  problems: { row: number; value: string; problem: string }[];
}

// ── review (shared with meeting attendance) ──

export const editRecordSchema = z.object({
  status: z.enum(['PRESENT', 'ABSENT', 'EXCUSED', 'REVIEW']),
  note: z.string().trim().min(1, 'Add a short note for this change.').max(200),
});

export const addRecordSchema = editRecordSchema.extend({ studentId: uuid });

export const sessionsQuerySchema = z.object({
  status: z.enum(['REVIEW', 'FINAL', 'UNLOCKED']).optional(),
  sectionId: uuid.optional(),
  /** Filtered on the server so paging ("load more") and the total stay correct. */
  mode: z.enum(['ROLL_CALL', 'CSV_IMPORT', 'MEETING']).optional(),
  q: z.string().trim().max(60).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const bulkExportSchema = z.object({ sessionIds: z.array(uuid).min(1).max(200) });
