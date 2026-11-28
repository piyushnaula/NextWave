import { z } from 'zod';
import { CanvasMode } from './enums';

/**
 * University-wide policy document (versioned in `policy_versions`).
 * Meeting attendance sessions keep a snapshot of the meeting rules, so a
 * change only applies to new sessions (AdminSettings: "Changes apply to new sessions").
 */
export const ERP_COLUMN_ORDER = [
  'enrollment_id',
  'name',
  'email',
  'section',
  'date',
  'subject',
  'status',
  'decided_by',
  'reason',
  'join_time',
  'leave_time',
  'total_minutes',
  'presence_check',
  'note',
] as const;
export type ErpColumn = (typeof ERP_COLUMN_ORDER)[number];

/**
 * Checks an email pattern typed by an admin. These patterns run against text from the public
 * sign-up form, so a bad one is an outage: an invalid pattern throws on every request, and a
 * "repeat inside a repeat" (like `(a+)+`) lets one crafted email freeze the server (ReDoS).
 */
export function emailPatternProblem(pattern: string, needsCapture = false): string | null {
  if (!pattern.startsWith('^') || !pattern.endsWith('$')) return 'The pattern must start with ^ and end with $.';
  let groups: number;
  try {
    // "pattern|" always matches the empty string, which tells us how many capture groups there are.
    groups = (new RegExp(`${pattern}|`).exec('')?.length ?? 1) - 1;
  } catch {
    return 'This is not a valid pattern.';
  }
  if (/\([^()]*[+*][^()]*\)\s*[+*{]/.test(pattern)) return 'A repeated group that itself repeats (like (a+)+) is not allowed: one crafted email could freeze the server.';
  if (needsCapture && groups < 1) return 'The student pattern needs brackets ( ) around the enrollment ID part.';
  return null;
}
const emailPattern = (needsCapture: boolean) =>
  z
    .string()
    .min(1)
    .max(200)
    .superRefine((p, ctx) => {
      const problem = emailPatternProblem(p, needsCapture);
      if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
    });

export const policySchema = z.object({
  auth: z.object({
    allowedDomain: z.literal('gehu.ac.in'),
    passwordMinLength: z.union([z.literal(8), z.literal(10), z.literal(12)]),
    otpTtlMinutes: z.union([z.literal(5), z.literal(10)]),
    lockout: z.object({
      maxAttempts: z.union([z.literal(3), z.literal(5)]),
      lockoutMinutes: z.union([z.literal(15), z.literal(30)]),
    }),
    sessionTtlDays: z.union([z.literal(7), z.literal(30)]),
    studentEmailPattern: emailPattern(true),
    staffEmailPattern: emailPattern(false),
  }),
  meeting: z.object({
    presenceCheckDefault: z.boolean(),
    presenceAnswerS: z.union([z.literal(30), z.literal(60), z.literal(90)]),
    leftEarlyPct: z.number().int().min(50).max(95),
    shortStayMin: z.number().int().min(5).max(120),
    camerasOffAtJoin: z.boolean(),
    reconnectGraceS: z.number().int().min(0).max(120),
  }),
  canvas: z.object({ defaultMode: z.nativeEnum(CanvasMode) }),
  attendance: z.object({ lowWarningPct: z.number().int().min(50).max(95) }),
  erp: z.object({
    columns: z.array(z.enum(ERP_COLUMN_ORDER)).min(1),
    dateFormat: z.enum(['YYYY-MM-DD', 'DD/MM/YYYY']),
    statusWords: z.enum(['FULL', 'SHORT']),
  }),
  retention: z.object({
    appealWindowDays: z.number().int().min(1).max(60),
    chatMessages: z.enum(['2y', '1y']),
    canvasBoards: z.enum(['semester', '1y']),
  }),
  files: z.object({
    maxSizeMb: z.union([z.literal(10), z.literal(25), z.literal(50)]),
    allowedTypes: z.array(z.string().regex(/^[a-z0-9]{1,8}$/)).min(1),
  }),
  chat: z.object({ rateLimitPerMin: z.union([z.literal(30), z.literal(60)]) }),
  notify: z.object({
    defaultQuietHours: z.enum(['22:00-07:00', '23:00-06:00', 'off']),
  }),
});
export type Policy = z.infer<typeof policySchema>;

export const DEFAULT_STUDENT_EMAIL_PATTERN = '^([a-z]+)\\.(\\d{6,12})@gehu\\.ac\\.in$';
export const DEFAULT_STAFF_EMAIL_PATTERN = '^[a-z]+\\.[a-z]+@gehu\\.ac\\.in$';

export const DEFAULT_POLICY: Policy = {
  auth: {
    allowedDomain: 'gehu.ac.in',
    passwordMinLength: 8,
    otpTtlMinutes: 10,
    lockout: { maxAttempts: 5, lockoutMinutes: 15 },
    sessionTtlDays: 30,
    studentEmailPattern: DEFAULT_STUDENT_EMAIL_PATTERN,
    staffEmailPattern: DEFAULT_STAFF_EMAIL_PATTERN,
  },
  meeting: {
    presenceCheckDefault: true,
    presenceAnswerS: 60,
    leftEarlyPct: 70,
    shortStayMin: 40,
    camerasOffAtJoin: true,
    reconnectGraceS: 30,
  },
  canvas: { defaultMode: CanvasMode.DRAW_ALL_EDIT_OWN },
  attendance: { lowWarningPct: 75 },
  erp: {
    columns: [
      'enrollment_id',
      'name',
      'email',
      'section',
      'status',
      'decided_by',
      'reason',
      'join_time',
      'leave_time',
      'total_minutes',
      'presence_check',
      'note',
    ],
    dateFormat: 'YYYY-MM-DD',
    statusWords: 'FULL',
  },
  retention: {
    appealWindowDays: 14,
    chatMessages: '2y',
    canvasBoards: 'semester',
  },
  files: { maxSizeMb: 25, allowedTypes: ['jpg', 'jpeg', 'png', 'mp4', 'pdf', 'docx', 'pptx', 'zip'] },
  chat: { rateLimitPerMin: 30 },
  notify: { defaultQuietHours: '22:00-07:00' },
};

/** Extensions that are never accepted, whatever the allow-list says. */
export const BLOCKED_FILE_TYPES = ['exe', 'bat', 'cmd', 'msi', 'sh', 'js', 'html', 'htm', 'svg', 'apk'] as const;
