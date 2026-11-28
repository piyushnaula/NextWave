import { DEFAULT_STAFF_EMAIL_PATTERN, DEFAULT_STUDENT_EMAIL_PATTERN } from './policy';

export type EmailKind = 'STUDENT' | 'STAFF' | 'INVALID';

export interface ParsedEmail {
  email: string;
  kind: EmailKind;
  /** Enrollment ID read from a student-pattern address, else null. */
  enrollmentId: string | null;
  /** True when the domain is the allowed one, even if the pattern did not match. */
  domainOk: boolean;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Classify a university email. The role NEVER comes from this result (it comes from the
 * roster); the email only gives us the enrollment ID to cross-check (FR-4).
 * Patterns are policy-configurable because the real GEHU formats must be verified.
 */
export function parseUniversityEmail(
  raw: string,
  opts: { domain?: string; studentPattern?: string; staffPattern?: string } = {},
): ParsedEmail {
  const email = normalizeEmail(raw);
  const domain = (opts.domain ?? 'gehu.ac.in').toLowerCase();
  const domainOk = email.endsWith(`@${domain}`) && email.indexOf('@') === email.lastIndexOf('@');
  if (!domainOk) return { email, kind: 'INVALID', enrollmentId: null, domainOk: false };

  const student = new RegExp(opts.studentPattern ?? DEFAULT_STUDENT_EMAIL_PATTERN).exec(email);
  if (student) {
    // The enrollment ID is the last capture group in the pattern.
    const id = student[student.length - 1] ?? null;
    return { email, kind: 'STUDENT', enrollmentId: id, domainOk: true };
  }
  if (new RegExp(opts.staffPattern ?? DEFAULT_STAFF_EMAIL_PATTERN).test(email)) {
    return { email, kind: 'STAFF', enrollmentId: null, domainOk: true };
  }
  return { email, kind: 'INVALID', enrollmentId: null, domainOk: true };
}

const TITLES = /^(dr|prof|mr|mrs|ms|miss|er|shri|smt)\.?$/i;

/**
 * Staff email proposed from a name: "Dr. Meera Joshi" → "meera.joshi@gehu.ac.in" (first.last, the
 * default staff format). Returns null when the name has fewer than two usable words; the admin
 * then types the address. A suggestion only: the server still checks pattern and uniqueness.
 */
export function suggestStaffEmail(name: string, domain = 'gehu.ac.in'): string | null {
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/\s+/)
    .filter((w) => w && !TITLES.test(w))
    .map((w) => w.toLowerCase().replace(/[^a-z]/g, ''))
    .filter(Boolean);
  if (words.length < 2) return null;
  return `${words[0]}.${words[words.length - 1]}@${domain.toLowerCase()}`;
}

/** UI hint only ("✓ enrollment ID read: …"); the server re-parses. */
export function readEnrollmentHint(raw: string): string | null {
  return parseUniversityEmail(raw).enrollmentId;
}
