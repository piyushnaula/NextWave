/**
 * Regression tests for the defects found in the 27 Nov 2026 code review
 * (docs/reviews/2026-11-27-code-review.md). Each test names the finding it pins down.
 */
import { INestApplication } from '@nestjs/common';
import { DEFAULT_POLICY, emailPatternProblem, policySchema } from '@nextwave/shared';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { MailService } from '../src/mail/mail.service';
import { RosterService } from '../src/modules/admin/roster.service';
import { elementLabel, pgSafe, sanitizeElement } from '../src/modules/canvas/canvas.logic';
import { createApp, createUser, login, PASSWORD, resetDb, seedOrg, trackFlows } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let flows: Map<string, string>;
let mail: MailService;
let org: Awaited<ReturnType<typeof seedOrg>>;
let adminToken: string;
let adminId: string;
const http = () => request(app.getHttpServer());
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const asAdmin = (r: request.Test) => r.set(bearer(adminToken));

function lastCode(email: string): string {
  const code = [...mail.testOutbox].reverse().find((m) => m.to === email)?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error(`no code for ${email}`);
  return code;
}
/** Lets the next "send code" through without waiting out the 60 s cooldown. */
const skipCooldown = (email: string) => prisma.otpChallenge.updateMany({ where: { email }, data: { lastSentAt: new Date(Date.now() - 120_000) } });

beforeAll(async () => {
  app = await createApp();
  flows = trackFlows(app);
  mail = app.get(MailService);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  mail.testOutbox.length = 0;
  org = await seedOrg(prisma);
  const admin = await createUser(prisma, org.org.id, { email: 'admin.office@gehu.ac.in', role: 'ADMIN' });
  adminId = admin.id;
  adminToken = (await login(app, admin.email)).token;
});

describe('H1: rejecting a real pending sign-up', () => {
  it('works for a person who signed up through the app (their audit row no longer blocks the delete)', async () => {
    const email = 'kavyarawat.240121088@gehu.ac.in';
    await http().post('/api/v1/auth/signup/start').send({ name: 'Kavya Rawat', email, password: 'Secret123' }).expect(202);
    await http().post('/api/v1/auth/signup/verify').send({ email, code: lastCode(email), flowId: flows.get(email) }).expect(200);
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(await prisma.auditLog.count({ where: { actorId: u.id } })).toBe(1);

    await asAdmin(http().post(`/api/v1/admin/approvals/${u.id}`)).send({ decision: 'REJECT', reason: 'not on the rolls' }).expect(201);
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    // History is kept; only the link to the deleted account is cleared.
    const rows = await prisma.auditLog.findMany({ where: { entityId: u.id }, orderBy: { at: 'asc' } });
    expect(rows.map((r) => [r.action, r.actorId])).toEqual([['user.signup.pending', null], ['user.reject', adminId]]);
    // They can sign up again.
    await skipCooldown(email);
    await http().post('/api/v1/auth/signup/start').send({ name: 'Kavya Rawat', email, password: 'Secret123' }).expect(202);
  });

  it('the audit log is still append-only for everything else', async () => {
    const a = await prisma.auditLog.create({ data: { action: 'x.test', entityType: 'user', actorId: adminId, summary: 'original' } });
    await expect(prisma.auditLog.update({ where: { id: a.id }, data: { summary: 'tampered' } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.update({ where: { id: a.id }, data: { actorId: null, summary: 'tampered' } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.delete({ where: { id: a.id } })).rejects.toThrow(/append-only/);
  });
});

describe('H2: email codes cannot be brute-forced', () => {
  const email = 'meera.joshi@gehu.ac.in';
  const wrong = (good: string) => (good === '000000' ? '111111' : '000000');

  it('asking for a new code does not give a fresh set of tries', async () => {
    await createUser(prisma, org.org.id, { email, role: 'FACULTY' });
    const start = () => http().post('/api/v1/auth/password-reset/start').send({ email, newPassword: 'Attacker123' }).expect(202);
    const guess = (code: string) => http().post('/api/v1/auth/password-reset/verify').send({ email, code, flowId: flows.get(email) });

    await start();
    for (let i = 0; i < 4; i++) expect((await guess(wrong(lastCode(email)))).body.error.code).toBe('OTP_INVALID');
    // New code, 60 s later. Before the fix this reset the counter and the guessing could go on for ever.
    await skipCooldown(email);
    await start();
    const fifth = await guess(wrong(lastCode(email)));
    expect([fifth.status, fifth.body.error.code]).toEqual([429, 'OTP_LOCKED']);
    expect((await guess(lastCode(email))).body.error.code).toBe('OTP_LOCKED');
    await http().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
  });

  it('guesses sent together cannot test more codes than the limit', async () => {
    await createUser(prisma, org.org.id, { email, role: 'FACULTY' });
    await http().post('/api/v1/auth/password-reset/start').send({ email, newPassword: 'Attacker123' }).expect(202);
    const good = lastCode(email);
    const codes = Array.from({ length: 30 }, (_, i) => String(100000 + i)).filter((c) => c !== good);
    const res = await Promise.all(codes.map((code) => http().post('/api/v1/auth/password-reset/verify').send({ email, code, flowId: flows.get(email) })));
    // A response with `triesLeft` is a guess that was really compared. (Requests that arrive after
    // the lock find no active code and are refused without any comparison.)
    const compared = res.filter((r) => typeof r.body.error.details?.triesLeft === 'number');
    expect(compared.length).toBeLessThanOrEqual(DEFAULT_POLICY.auth.lockout.maxAttempts - 1);
    expect(res.some((r) => r.body.error.code === 'OTP_LOCKED')).toBe(true);
    expect(res.every((r) => r.status !== 200)).toBe(true);
  });

  it('a right code clears the counter; password reset does not reveal accounts through the cooldown', async () => {
    await createUser(prisma, org.org.id, { email, role: 'FACULTY' });
    const start = (e: string) => http().post('/api/v1/auth/password-reset/start').send({ email: e, newPassword: 'Newpass123' });
    await start(email).expect(202);
    // Second request inside the cooldown: same answer as for an address with no account.
    expect((await start(email)).status).toBe(202);
    expect((await start('nobody.here@gehu.ac.in')).status).toBe(202);
    expect((await http().post('/api/v1/auth/otp/resend').send({ email, purpose: 'RESET' })).status).toBe(202);
    await http().post('/api/v1/auth/password-reset/verify').send({ email, code: wrong(lastCode(email)), flowId: flows.get(email) }).expect(400);
    await http().post('/api/v1/auth/password-reset/verify').send({ email, code: lastCode(email), flowId: flows.get(email) }).expect(200);
    await http().post('/api/v1/auth/login').send({ email, password: 'Newpass123' }).expect(200);
  });

  it('one address gets a limited number of codes per hour', async () => {
    const e = 'piyushnaula.230111547@gehu.ac.in';
    const start = () => http().post('/api/v1/auth/signup/start').send({ name: 'P N', email: e, password: 'Secret123' });
    for (let i = 0; i < 8; i++) {
      await start().expect(202);
      await skipCooldown(e);
    }
    const ninth = await start();
    expect([ninth.status, ninth.body.error.code]).toEqual([429, 'OTP_COOLDOWN']);
  });
});

describe('H6: the roster never changes a staff role', () => {
  it('a faculty row for an admin leaves the admin an admin (and adds no classes)', async () => {
    const head = await createUser(prisma, org.org.id, { email: 'rakesh.bisht@gehu.ac.in', role: 'HEAD' });
    const csv = [
      'email,name,enrollment_id,role,course,year,section,subject',
      'admin.office@gehu.ac.in,Admin Office,,faculty,B.Tech CSE,2023,A,DBMS',
      'rakesh.bisht@gehu.ac.in,Prof. Rakesh Bisht,,faculty,B.Tech CSE,2023,B,DBMS',
    ].join('\n');
    const v = await asAdmin(http().post('/api/v1/admin/roster/validate')).attach('file', Buffer.from(csv), 'staff.csv').expect(201);
    const result = await app.get(RosterService).apply(v.body.id, adminId, org.org.id);
    expect(result).toMatchObject({ imported: 2, roleKept: 2 });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: adminId } })).toMatchObject({ role: 'ADMIN' });
    expect(await prisma.teachingAssignment.count({ where: { teacherId: adminId } })).toBe(0);
    // A head stays a head, and does get the class (heads teach).
    expect(await prisma.user.findUniqueOrThrow({ where: { id: head.id } })).toMatchObject({ role: 'HEAD' });
    expect(await prisma.teachingAssignment.count({ where: { teacherId: head.id, sectionId: org.secB.id } })).toBe(1);
    // The admin's session survived: their token still works.
    await asAdmin(http().get('/api/v1/admin/users')).expect(200);
  });

  it('M10: two rows with the same enrollment ID are caught in the file', async () => {
    const csv = [
      'email,name,enrollment_id,role,course,year,section,subject',
      'aman.230111501@gehu.ac.in,Aman,230111501,student,B.Tech CSE,2023,A,',
      'bina.230111502@gehu.ac.in,Bina,230111501,student,B.Tech CSE,2023,A,',
    ].join('\n');
    const v = await asAdmin(http().post('/api/v1/admin/roster/validate')).attach('file', Buffer.from(csv), 'dup.csv').expect(201);
    const row = (n: number) => v.body.rows.find((x: { row: number }) => x.row === n);
    expect(row(2).status).toBe('valid');
    expect(row(3)).toMatchObject({ status: 'invalid', notes: 'Same enrollment ID as row 2.' });
  });
});

describe('admin users: list, block, role and head-of', () => {
  it('M1: the search still applies on page 2; a tampered cursor is a 400', async () => {
    for (let i = 0; i < 5; i++) await createUser(prisma, org.org.id, { email: `rawat${i}.x@gehu.ac.in`, name: `Rawat ${i}`, sectionId: org.secA.id });
    for (let i = 0; i < 5; i++) await createUser(prisma, org.org.id, { email: `zeta${i}.x@gehu.ac.in`, name: `Zeta ${i}`, sectionId: org.secA.id });
    const p1 = await asAdmin(http().get('/api/v1/admin/users?q=rawat&limit=2')).expect(200);
    expect(p1.body.items.map((u: { name: string }) => u.name)).toEqual(['Rawat 0', 'Rawat 1']);
    const names: string[] = [];
    let cursor: string | null = p1.body.nextCursor;
    while (cursor) {
      const p = await asAdmin(http().get(`/api/v1/admin/users?q=rawat&limit=2&cursor=${encodeURIComponent(cursor)}`)).expect(200);
      names.push(...p.body.items.map((u: { name: string }) => u.name));
      cursor = p.body.nextCursor;
    }
    expect(names).toEqual(['Rawat 2', 'Rawat 3', 'Rawat 4']);
    const evil = Buffer.from(JSON.stringify({ name: { startsWith: 'a' }, id: 'x' })).toString('base64url');
    await asAdmin(http().get(`/api/v1/admin/users?cursor=${evil}`)).expect(400);
    await asAdmin(http().get('/api/v1/admin/audit?cursor=not-a-cursor')).expect(400);
  });

  it('M2: a pending sign-up cannot be blocked (unblock would have approved it)', async () => {
    const p = await createUser(prisma, org.org.id, { email: 'kavyarawat.240121088@gehu.ac.in', status: 'PENDING' });
    await asAdmin(http().post(`/api/v1/admin/users/${p.id}/block`)).send({ reason: 'looks odd' }).expect(422);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('PENDING');
  });

  it('M3: a role change ends the person’s sessions, not just the current token', async () => {
    const f = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    const l = await http().post('/api/v1/auth/login').send({ email: f.email, password: PASSWORD, remember: true }).expect(200);
    const cookie = (l.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('nw_rt='))!.split(';')[0]!;
    await asAdmin(http().patch(`/api/v1/admin/users/${f.id}`)).send({ role: 'ADMIN' }).expect(200);
    await http().get('/api/v1/me').set(bearer(l.body.accessToken)).expect(401);
    await http().post('/api/v1/auth/refresh').set('Cookie', cookie).expect(401);
  });

  it('M4: choosing a new course for a head replaces the old one', async () => {
    const bca = await prisma.orgUnit.create({ data: { orgId: org.org.id, parentId: org.root.id, type: 'COURSE', name: 'BCA', shortName: 'BCA', path: 'gehu/bca' } });
    const h = await createUser(prisma, org.org.id, { email: 'rakesh.bisht@gehu.ac.in', role: 'FACULTY' });
    await asAdmin(http().patch(`/api/v1/admin/users/${h.id}`)).send({ role: 'HEAD', courseId: org.course.id }).expect(200);
    const r = await asAdmin(http().patch(`/api/v1/admin/users/${h.id}`)).send({ courseId: bca.id }).expect(200);
    expect(r.body.headOf).toEqual([{ id: bca.id, name: 'BCA' }]);
  });
});

describe('H7 / M11 / M12: attendance scope and the final lock', () => {
  /** B.Tech CSE (seed) has head H. A second course ECE has its own teacher; H teaches one subject there. */
  async function twoCourses() {
    const mk = (type: 'COURSE' | 'YEAR' | 'SECTION', name: string, path: string, parentId: string) =>
      prisma.orgUnit.create({ data: { orgId: org.org.id, type, name, shortName: name, path, parentId } });
    const ece = await mk('COURSE', 'ECE', 'gehu/ece', org.root.id);
    const y = await mk('YEAR', '2023', 'gehu/ece/2023', ece.id);
    const eceA = await mk('SECTION', 'A', 'gehu/ece/2023/a', y.id);
    const maths = await prisma.subject.create({ data: { orgId: org.org.id, code: 'TMA-101', name: 'Maths', shortName: 'Maths' } });
    const teach = async (userId: string, sectionId: string, subjectId: string) => {
      await prisma.teachingAssignment.create({ data: { teacherId: userId, sectionId, subjectId } });
      await prisma.unitMember.upsert({ where: { unitId_userId: { unitId: sectionId, userId } }, create: { unitId: sectionId, userId, memberRole: 'TEACHER' }, update: {} });
    };
    const head = await createUser(prisma, org.org.id, { email: 'rakesh.bisht@gehu.ac.in', role: 'HEAD' });
    await prisma.unitMember.create({ data: { unitId: org.course.id, userId: head.id, memberRole: 'HEAD' } });
    await teach(head.id, eceA.id, maths.id);
    const eceTeacher = await createUser(prisma, org.org.id, { email: 'anita.semwal@gehu.ac.in', role: 'FACULTY' });
    await teach(eceTeacher.id, eceA.id, org.subject.id);
    const cseTeacher = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    await teach(cseTeacher.id, org.secA.id, org.subject.id);
    const eceStudent = await createUser(prisma, org.org.id, { email: 'eces.230111601@gehu.ac.in', sectionId: eceA.id, enrollmentId: '230111601' });
    const cseStudent = await createUser(prisma, org.org.id, { email: 'cses.230111602@gehu.ac.in', sectionId: org.secA.id, enrollmentId: '230111602' });
    const tok = async (email: string) => (await login(app, email)).token;
    const roll = async (token: string, sectionId: string, subjectId: string, studentId: string) =>
      (await http().post('/api/v1/attendance/roll-calls').set(bearer(token)).send({ sectionId, subjectId, marks: [{ studentId, status: 'PRESENT' }] }).expect(201)).body.id as string;
    const eceSession = await roll(await tok(eceTeacher.email), eceA.id, org.subject.id, eceStudent.id);
    const cseSession = await roll(await tok(cseTeacher.email), org.secA.id, org.subject.id, cseStudent.id);
    return { headToken: await tok(head.email), eceA, eceSession, cseSession, eceStudent, cseStudent, cseTeacherToken: await tok(cseTeacher.email) };
  }

  it('a head who only teaches in another course’s section has no head powers there', async () => {
    const x = await twoCourses();
    // Own course: full head access.
    await http().get(`/api/v1/attendance/sessions/${x.cseSession}`).set(bearer(x.headToken)).expect(200);
    // Other course, where the head merely teaches Maths: another teacher's session is out of reach.
    await http().get(`/api/v1/attendance/sessions/${x.eceSession}`).set(bearer(x.headToken)).expect(404);
    await http().post(`/api/v1/attendance/sessions/${x.eceSession}/finalize`).set(bearer(x.headToken)).expect(404);
    await http().patch(`/api/v1/attendance/sessions/${x.eceSession}/records/${x.eceStudent.id}`).set(bearer(x.headToken)).send({ status: 'ABSENT', note: 'Absent' }).expect(404);
    expect((await prisma.attendanceSession.findUniqueOrThrow({ where: { id: x.eceSession } })).status).toBe('REVIEW');
  });

  it('M12: ?sectionId= narrows the list, it does not widen the head’s scope', async () => {
    const x = await twoCourses();
    const all = await http().get('/api/v1/attendance/sessions').set(bearer(x.headToken)).expect(200);
    expect(all.body.items.map((s: { id: string }) => s.id)).toEqual([x.cseSession]);
    const other = await http().get(`/api/v1/attendance/sessions?sectionId=${x.eceA.id}`).set(bearer(x.headToken)).expect(200);
    expect(other.body.items).toEqual([]);
    const own = await http().get(`/api/v1/attendance/sessions?sectionId=${org.secA.id}`).set(bearer(x.headToken)).expect(200);
    expect(own.body.items).toHaveLength(1);
    await http().get('/api/v1/attendance/sessions?cursor=garbage').set(bearer(x.headToken)).expect(400);
  });

  it('M11: an edit and a finalize sent together never leave a changed FINAL session', async () => {
    const x = await twoCourses();
    for (let round = 0; round < 6; round++) {
      await prisma.attendanceSession.update({ where: { id: x.cseSession }, data: { status: 'REVIEW', finalizedAt: null } });
      await prisma.attendanceRecord.updateMany({ where: { sessionId: x.cseSession }, data: { status: 'PRESENT', note: null } });
      const [edit, fin] = await Promise.all([
        http().patch(`/api/v1/attendance/sessions/${x.cseSession}/records/${x.cseStudent.id}`).set(bearer(x.cseTeacherToken)).send({ status: 'ABSENT', note: 'Absent' }),
        http().post(`/api/v1/attendance/sessions/${x.cseSession}/finalize`).set(bearer(x.cseTeacherToken)),
      ]);
      expect([200, 201]).toContain(fin.status);
      const s = await prisma.attendanceSession.findUniqueOrThrow({ where: { id: x.cseSession } });
      const rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { sessionId: x.cseSession } });
      expect(s.status).toBe('FINAL');
      // Either the edit got in before the lock (200) or it was refused (409). Never "refused but written".
      if (edit.status === 409) expect(rec.status).toBe('PRESENT');
      else expect([edit.status, rec.status]).toEqual([200, 'ABSENT']);
      const again = await http().patch(`/api/v1/attendance/sessions/${x.cseSession}/records/${x.cseStudent.id}`).set(bearer(x.cseTeacherToken)).send({ status: 'PRESENT', note: 'Late' });
      expect(again.body.error.code).toBe('SESSION_FINAL');
    }
  });
});

describe('M8: email patterns typed by an admin', () => {
  it('rejects patterns that would break or freeze sign-up, and accepts the defaults', () => {
    expect(emailPatternProblem(DEFAULT_POLICY.auth.studentEmailPattern, true)).toBeNull();
    expect(emailPatternProblem(DEFAULT_POLICY.auth.staffEmailPattern)).toBeNull();
    expect(emailPatternProblem('^([a-z-]+)\\.(\\d{6,12})@gehu\\.ac\\.in$', true)).toBeNull();
    expect(emailPatternProblem('^([a-z]+@gehu\\.ac\\.in$')).toMatch(/not a valid/);
    expect(emailPatternProblem('[a-z]+@gehu\\.ac\\.in')).toMatch(/start with/);
    expect(emailPatternProblem('^([a-z]+)+\\.(\\d+)@gehu\\.ac\\.in$', true)).toMatch(/freeze/);
    expect(emailPatternProblem('^[a-z]+\\.\\d{6,12}@gehu\\.ac\\.in$', true)).toMatch(/brackets/);
    expect(policySchema.safeParse(DEFAULT_POLICY).success).toBe(true);
  });

  it('the API refuses to save a broken pattern', async () => {
    const bad = { ...DEFAULT_POLICY, auth: { ...DEFAULT_POLICY.auth, staffEmailPattern: '^([a-z]+' } };
    await asAdmin(http().put('/api/v1/admin/policies')).send(bad).expect(400);
    await http().post('/api/v1/auth/signup/start').send({ name: 'P N', email: 'piyushnaula.230111547@gehu.ac.in', password: 'Secret123' }).expect(202);
  });
});

describe('M21: canvas text is always storable', () => {
  it('labels are cut between characters, never through one; NUL and half pairs are removed', () => {
    const text = `${'a'.repeat(38)}😀${'b'.repeat(10)}`; // the emoji straddles the old cut at index 39
    const label = elementLabel({ type: 'text', text });
    expect(label.isWellFormed()).toBe(true);
    expect(label).toContain('😀');
    expect(pgSafe('a\u0000b\uD83Dc')).toBe('ab�c');
    const el = { id: 'e1', type: 'text', version: 1, isDeleted: false, index: 'a0', text: 'x\u0000y\uD83D', nested: { label: '\uDE00z' } } as never;
    const out = sanitizeElement(el, 'user-1');
    expect(out.ok).toBe(true);
    if (out.ok) {
      const json = JSON.stringify(out.element);
      expect(json).not.toContain('\\u0000');
      expect(JSON.stringify(out.element).isWellFormed()).toBe(true);
    }
  });

  it('Postgres accepts a row made from such text', async () => {
    const label = elementLabel({ type: 'text', text: `${'a'.repeat(38)}😀${'b'.repeat(10)}` });
    await expect(prisma.auditLog.create({ data: { action: 'x.test', entityType: 'canvas', summary: 'label', after: { label, raw: pgSafe('x\u0000\uD83D') } } })).resolves.toBeTruthy();
  });
});

describe('M6: a code alone cannot finish someone else’s sign-up or reset', () => {
  const email = 'piyushnaula.230111547@gehu.ac.in';

  it('an attacker who restarts the sign-up with their own password cannot get the owner to confirm it', async () => {
    await prisma.rosterEntry.create({ data: { orgId: org.org.id, email, name: 'Piyush Naula', enrollmentId: '230111547', role: 'STUDENT', sectionId: org.secB.id } });
    // The owner starts in their browser...
    const mine = await http().post('/api/v1/auth/signup/start').send({ name: 'Piyush Naula', email, password: 'OwnerPass1' }).expect(202);
    expect(mine.body.flowId).toEqual(expect.any(String));
    // ...the attacker restarts it with a password they know. The owner's inbox gets the new code.
    await skipCooldown(email);
    await http().post('/api/v1/auth/signup/start').send({ name: 'Piyush Naula', email, password: 'Attacker123' }).expect(202);
    const code = lastCode(email);
    // The owner types that code into their own page (their flow id): refused, no account made.
    const r = await http().post('/api/v1/auth/signup/verify').send({ email, code, flowId: mine.body.flowId });
    expect([r.status, r.body.error.code]).toEqual([400, 'OTP_INVALID']);
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    // A verify without any flow id is not accepted at all.
    await http().post('/api/v1/auth/signup/verify').send({ email, code }).expect(400);
    // Starting again in the owner's browser works end to end with the owner's password.
    await skipCooldown(email);
    await http().post('/api/v1/auth/signup/start').send({ name: 'Piyush Naula', email, password: 'OwnerPass1' }).expect(202);
    await http().post('/api/v1/auth/signup/verify').send({ email, code: lastCode(email), flowId: flows.get(email) }).expect(200);
    await http().post('/api/v1/auth/login').send({ email, password: 'OwnerPass1' }).expect(200);
    await http().post('/api/v1/auth/login').send({ email, password: 'Attacker123' }).expect(401);
  });

  it('the same holds for password reset, and unknown addresses get a flow id too', async () => {
    const staff = 'meera.joshi@gehu.ac.in';
    await createUser(prisma, org.org.id, { email: staff, role: 'FACULTY' });
    const mine = await http().post('/api/v1/auth/password-reset/start').send({ email: staff, newPassword: 'OwnerNew123' }).expect(202);
    await skipCooldown(staff);
    await http().post('/api/v1/auth/password-reset/start').send({ email: staff, newPassword: 'Attacker123' }).expect(202);
    await http().post('/api/v1/auth/password-reset/verify').send({ email: staff, code: lastCode(staff), flowId: mine.body.flowId }).expect(400);
    await http().post('/api/v1/auth/login').send({ email: staff, password: 'Attacker123' }).expect(401);
    await http().post('/api/v1/auth/login').send({ email: staff, password: PASSWORD }).expect(200);
    const ghost = await http().post('/api/v1/auth/password-reset/start').send({ email: 'nobody.here@gehu.ac.in', newPassword: 'Whatever123' }).expect(202);
    expect(ghost.body.flowId).toEqual(expect.any(String));
  });
});
