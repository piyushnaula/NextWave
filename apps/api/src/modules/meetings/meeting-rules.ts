import type { MeetingRole } from '@nextwave/shared';

/**
 * Pure meeting rules (no I/O, unit-tested). A link alone never lets anyone in: every join goes
 * through `decideJoin`, and LiveKit only accepts our short-lived tokens.
 */

export type Access = 'SECTION' | 'COURSE' | 'ORG' | 'INVITE';

export interface JoinContext {
  meeting: { access: Access; unitId: string | null; hostId: string; status: 'SCHEDULED' | 'LIVE' | 'ENDED'; orgId: string };
  user: { id: string; role: 'STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN'; orgId: string };
  /** Units the user belongs to (any member role) and their ancestors. */
  memberUnits: ReadonlySet<string>;
  /** Units where the user is a STUDENT member, plus ancestors (the attendance roster). */
  studentUnits: ReadonlySet<string>;
  invited: boolean;
  banned: boolean;
}

export type JoinDecision =
  | { ok: true; role: MeetingRole; inRoster: boolean }
  | { ok: false; code: 'NOT_FOUND' | 'MEETING_ENDED' | 'REMOVED_FROM_MEETING' | 'SECTION_RESTRICTED' | 'NOT_INVITED' };

/** Who is on the roster (counted for attendance) for each access type. */
export function inRoster(ctx: Pick<JoinContext, 'meeting' | 'user' | 'studentUnits' | 'invited'>): boolean {
  const { meeting: m, user } = ctx;
  if (user.id === m.hostId) return false;
  switch (m.access) {
    case 'SECTION':
    case 'COURSE':
      return !!m.unitId && ctx.studentUnits.has(m.unitId);
    case 'ORG':
      return user.role === 'STUDENT';
    case 'INVITE':
      return ctx.invited;
  }
}

export function decideJoin(ctx: JoinContext): JoinDecision {
  const { meeting: m, user } = ctx;
  if (user.orgId !== m.orgId) return { ok: false, code: 'NOT_FOUND' };
  if (m.status === 'ENDED') return { ok: false, code: 'MEETING_ENDED' };
  if (user.id === m.hostId) return { ok: true, role: 'host', inRoster: false };
  if (ctx.banned) return { ok: false, code: 'REMOVED_FROM_MEETING' };
  const roster = inRoster(ctx);
  const role: MeetingRole = roster ? 'participant' : 'guest';
  // Admins may join any meeting of their org as an observer (not counted).
  if (user.role === 'ADMIN') return { ok: true, role: 'guest', inRoster: false };
  // Invitees are let in whatever the access type (that is how a guest joins a section class).
  if (ctx.invited) return { ok: true, role, inRoster: roster };
  switch (m.access) {
    case 'ORG':
      return { ok: true, role, inRoster: roster };
    case 'INVITE':
      return { ok: false, code: 'NOT_INVITED' };
    case 'SECTION':
    case 'COURSE':
      return m.unitId && ctx.memberUnits.has(m.unitId) ? { ok: true, role, inRoster: roster } : { ok: false, code: 'SECTION_RESTRICTED' };
  }
}

export interface CreateContext {
  role: 'FACULTY' | 'HEAD' | 'ADMIN';
  taughtSections: ReadonlySet<string>;
  /** Sections under courses the user heads. */
  headedSections: ReadonlySet<string>;
  headedCourses: ReadonlySet<string>;
}

/** Who may create which kind of meeting. Returns a reason when not allowed. */
export function canCreate(access: Access, unit: { id: string; type: string } | null, ctx: CreateContext): string | null {
  if (ctx.role === 'ADMIN') return access === 'SECTION' && unit?.type !== 'SECTION' ? 'Pick a section.' : access === 'COURSE' && unit?.type !== 'COURSE' ? 'Pick a course.' : null;
  switch (access) {
    case 'INVITE':
      return null;
    case 'ORG':
      return ctx.role === 'HEAD' ? null : 'Only heads and admins can open a meeting to the whole university.';
    case 'COURSE':
      if (!unit || unit.type !== 'COURSE') return 'Pick a course.';
      return ctx.headedCourses.has(unit.id) ? null : 'You can open course meetings only for the course you head (or a course above it).';
    case 'SECTION':
      if (!unit || unit.type !== 'SECTION') return 'Pick a section.';
      return ctx.taughtSections.has(unit.id) || ctx.headedSections.has(unit.id) ? null : 'You can host only sections you teach.';
  }
}

/**
 * Minutes a person was in the call: the union of JOIN→LEAVE intervals clipped to the meeting
 * window. An unmatched JOIN counts until `until` (end of meeting, or now if still live).
 * Duplicate JOINs (reconnects before the LEAVE webhook arrives) do not double count.
 */
export function minutesIn(events: { event: 'JOIN' | 'LEAVE' | 'CHECK_OK'; at: Date }[], windowStart: Date, until: Date): number {
  const sorted = [...events].filter((e) => e.event !== 'CHECK_OK').sort((a, b) => a.at.getTime() - b.at.getTime());
  let open: number | null = null;
  let ms = 0;
  const lo = windowStart.getTime();
  const hi = until.getTime();
  const add = (a: number, b: number) => {
    const s = Math.max(a, lo);
    const e = Math.min(b, hi);
    if (e > s) ms += e - s;
  };
  for (const e of sorted) {
    const t = e.at.getTime();
    if (e.event === 'JOIN') open ??= t;
    else if (open !== null) {
      add(open, t);
      open = null;
    }
  }
  if (open !== null) add(open, hi);
  return Math.round(ms / 60_000);
}

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Minimal RFC 5545 calendar file for "Add to calendar". */
export function buildIcs(e: { uid: string; title: string; start: Date; durationMin: number; url: string; description: string; now?: Date }): string {
  const end = new Date(e.start.getTime() + e.durationMin * 60_000);
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NextWave//GEHU//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${e.uid}@nextwave`,
    `DTSTAMP:${icsDate(e.now ?? new Date())}`,
    `DTSTART:${icsDate(e.start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(e.title)}`,
    `DESCRIPTION:${icsText(e.description)}`,
    `URL:${e.url}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
