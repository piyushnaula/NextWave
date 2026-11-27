import { buildIcs, canCreate, decideJoin, JoinContext, minutesIn } from './meeting-rules';

type Over = Partial<Omit<JoinContext, 'meeting' | 'user'>> & { meeting?: Partial<JoinContext['meeting']>; user?: Partial<JoinContext['user']> };
const base = (over: Over = {}): JoinContext => ({
  meeting: { access: 'SECTION', unitId: 'secA', hostId: 'host', status: 'LIVE', orgId: 'gehu', ...over.meeting },
  user: { id: 'u1', role: 'STUDENT', orgId: 'gehu', ...over.user },
  memberUnits: over.memberUnits ?? new Set(['secA', 'y23', 'btech', 'gehu-root']),
  studentUnits: over.studentUnits ?? new Set(['secA', 'y23', 'btech', 'gehu-root']),
  invited: over.invited ?? false,
  banned: over.banned ?? false,
});

describe('decideJoin', () => {
  it('section meeting: own students are participants on the roster', () => {
    expect(decideJoin(base())).toEqual({ ok: true, role: 'participant', inRoster: true });
  });
  it('a student of another section is restricted — even with the link', () => {
    const other = base({ memberUnits: new Set(['secB', 'y23']), studentUnits: new Set(['secB', 'y23']) });
    expect(decideJoin(other)).toEqual({ ok: false, code: 'SECTION_RESTRICTED' });
  });
  it('a teacher of the section joins as a guest (not counted)', () => {
    expect(decideJoin(base({ user: { role: 'FACULTY' }, studentUnits: new Set() }))).toEqual({ ok: true, role: 'guest', inRoster: false });
  });
  it('an invited student of another section joins as a guest', () => {
    expect(decideJoin(base({ memberUnits: new Set(['secB']), studentUnits: new Set(['secB']), invited: true }))).toEqual({ ok: true, role: 'guest', inRoster: false });
  });
  it('host always in (unless ended); admin observes', () => {
    expect(decideJoin(base({ user: { id: 'host', role: 'FACULTY' }, memberUnits: new Set() }))).toEqual({ ok: true, role: 'host', inRoster: false });
    expect(decideJoin(base({ user: { role: 'ADMIN' }, memberUnits: new Set(), studentUnits: new Set() }))).toEqual({ ok: true, role: 'guest', inRoster: false });
  });
  it('banned, ended and other-org are refused in that order', () => {
    expect(decideJoin(base({ banned: true }))).toEqual({ ok: false, code: 'REMOVED_FROM_MEETING' });
    expect(decideJoin(base({ meeting: { status: 'ENDED' } }))).toEqual({ ok: false, code: 'MEETING_ENDED' });
    expect(decideJoin(base({ user: { orgId: 'other' } }))).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(decideJoin(base({ meeting: { status: 'ENDED' }, user: { id: 'host' } }))).toEqual({ ok: false, code: 'MEETING_ENDED' });
  });
  it('course meetings reach every section below the course', () => {
    const ctx = base({ meeting: { access: 'COURSE', unitId: 'btech' } });
    expect(decideJoin(ctx)).toEqual({ ok: true, role: 'participant', inRoster: true });
    expect(decideJoin(base({ meeting: { access: 'COURSE', unitId: 'bca' } }))).toEqual({ ok: false, code: 'SECTION_RESTRICTED' });
  });
  it('invite-only: invitees in, others out; org: everyone, students counted', () => {
    expect(decideJoin(base({ meeting: { access: 'INVITE', unitId: null } }))).toEqual({ ok: false, code: 'NOT_INVITED' });
    expect(decideJoin(base({ meeting: { access: 'INVITE', unitId: null }, invited: true }))).toEqual({ ok: true, role: 'participant', inRoster: true });
    expect(decideJoin(base({ meeting: { access: 'ORG', unitId: null }, memberUnits: new Set() }))).toEqual({ ok: true, role: 'participant', inRoster: true });
    expect(decideJoin(base({ meeting: { access: 'ORG', unitId: null }, user: { role: 'FACULTY' } }))).toEqual({ ok: true, role: 'guest', inRoster: false });
  });
});

describe('canCreate', () => {
  const fac = { role: 'FACULTY' as const, taughtSections: new Set(['secA']), headedSections: new Set<string>(), headedCourses: new Set<string>() };
  const head = { role: 'HEAD' as const, taughtSections: new Set<string>(), headedSections: new Set(['secA', 'secB']), headedCourses: new Set(['btech']) };
  const sec = (id: string) => ({ id, type: 'SECTION' });
  it('faculty: taught sections and invite-only; not course/org/untaught', () => {
    expect(canCreate('SECTION', sec('secA'), fac)).toBeNull();
    expect(canCreate('SECTION', sec('secB'), fac)).toMatch(/only sections you teach/);
    expect(canCreate('INVITE', null, fac)).toBeNull();
    expect(canCreate('COURSE', { id: 'btech', type: 'COURSE' }, fac)).toMatch(/course you head/);
    expect(canCreate('ORG', null, fac)).toMatch(/heads and admins/);
  });
  it('head: sections and course they head, org; unit types must match', () => {
    expect(canCreate('SECTION', sec('secB'), head)).toBeNull();
    expect(canCreate('COURSE', { id: 'btech', type: 'COURSE' }, head)).toBeNull();
    expect(canCreate('COURSE', { id: 'bca', type: 'COURSE' }, head)).not.toBeNull();
    expect(canCreate('ORG', null, head)).toBeNull();
    expect(canCreate('SECTION', { id: 'btech', type: 'COURSE' }, head)).toBe('Pick a section.');
  });
  it('admin: anything, but still a matching unit', () => {
    const admin = { role: 'ADMIN' as const, taughtSections: new Set<string>(), headedSections: new Set<string>(), headedCourses: new Set<string>() };
    expect(canCreate('SECTION', sec('secZ'), admin)).toBeNull();
    expect(canCreate('COURSE', sec('secZ'), admin)).toBe('Pick a course.');
  });
});

describe('minutesIn', () => {
  const t = (m: number) => new Date(Date.UTC(2026, 9, 22, 10, m));
  const start = t(0);
  const end = t(55);
  it('sums intervals, clips to the window, ignores CHECK_OK', () => {
    const ev = [
      { event: 'JOIN' as const, at: t(-5) }, // early join counts from the start
      { event: 'CHECK_OK' as const, at: t(20) },
      { event: 'LEAVE' as const, at: t(30) },
      { event: 'JOIN' as const, at: t(33) },
      { event: 'LEAVE' as const, at: t(60) }, // stayed after the end: clipped
    ];
    expect(minutesIn(ev, start, end)).toBe(30 + 22);
  });
  it('an open join counts until the end; duplicate joins do not double count', () => {
    expect(minutesIn([{ event: 'JOIN', at: t(10) }, { event: 'JOIN', at: t(12) }], start, end)).toBe(45);
    expect(minutesIn([], start, end)).toBe(0);
    expect(minutesIn([{ event: 'LEAVE', at: t(10) }], start, end)).toBe(0);
  });
});

describe('buildIcs', () => {
  it('escapes text and uses UTC times with CRLF', () => {
    const ics = buildIcs({ uid: 'm1', title: 'DBMS, joins; part 2', start: new Date('2026-10-23T04:30:00Z'), durationMin: 55, url: 'http://localhost:5173/meetings/m1', description: 'Line 1\nLine 2', now: new Date('2026-10-22T00:00:00Z') });
    expect(ics).toContain('DTSTART:20261023T043000Z\r\n');
    expect(ics).toContain('DTEND:20261023T052500Z\r\n');
    expect(ics).toContain('SUMMARY:DBMS\\, joins\\; part 2\r\n');
    expect(ics).toContain('DESCRIPTION:Line 1\\nLine 2\r\n');
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
  });
});
