import { INestApplication } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { MailService } from '../src/mail/mail.service';
import { generateTempPassword } from '../src/modules/admin/staff-accounts.service';
import { createApp, createUser, login, PASSWORD, resetDb, seedOrg, trackFlows } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let flows: Map<string, string>;
let mail: MailService;
let org: Awaited<ReturnType<typeof seedOrg>>;
let adminToken: string;
let adminId: string;
const http = () => request(app.getHttpServer());
const asAdmin = (r: request.Test) => r.set('Authorization', `Bearer ${adminToken}`);
const as = (token: string, r: request.Test) => r.set('Authorization', `Bearer ${token}`);
const NEW_PASSWORD = 'MyOwnPass2026';
const TEMP_FORMAT = /^[A-HJ-NP-Za-hjkmnp-z2-9]{4}-[A-HJ-NP-Za-hjkmnp-z2-9]{4}-[A-HJ-NP-Za-hjkmnp-z2-9]{4}$/;

/** Admin creates a staff account; returns the one-time credentials. */
async function createStaff(body: Record<string, unknown>) {
  const r = await asAdmin(http().post('/api/v1/admin/staff')).send(body).expect(201);
  return r.body as { id: string; name: string; email: string; role: string; temporaryPassword: string; expiresAt: string };
}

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

describe('admin creates a staff account', () => {
  it('generates the email from the name and a temporary password that is stored only as a hash', async () => {
    const c = await createStaff({ name: 'Dr. Meera Joshi', role: 'FACULTY' });
    expect(c).toMatchObject({ name: 'Dr. Meera Joshi', email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    expect(c.temporaryPassword).toMatch(TEMP_FORMAT);
    const days = (new Date(c.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    const u = await prisma.user.findUniqueOrThrow({ where: { email: c.email } });
    expect(u).toMatchObject({ role: 'FACULTY', status: 'ACTIVE', mustChangePassword: true, approvedById: adminId, onboardedAt: null });
    expect(u.passwordHash).not.toContain(c.temporaryPassword);
    expect(await verify(u.passwordHash, c.temporaryPassword)).toBe(true);
    expect(await prisma.rosterEntry.findFirstOrThrow({ where: { email: c.email } })).toMatchObject({ role: 'FACULTY', active: true });
    expect(await prisma.userSettings.count({ where: { userId: u.id } })).toBe(1);

    // The clear-text password is nowhere but the response: not in the audit log, not in the email.
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.staff.create', entityId: u.id } });
    expect(JSON.stringify(audit)).not.toContain(c.temporaryPassword);
    expect(audit.actorId).toBe(adminId);
    const sent = mail.testOutbox.filter((m) => m.to === c.email);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).not.toContain(c.temporaryPassword);

    const detail = await asAdmin(http().get(`/api/v1/admin/users/${u.id}`)).expect(200);
    expect(detail.body).toMatchObject({ category: 'STAFF', mustChangePassword: true });
    expect(JSON.stringify(detail.body)).not.toContain(c.temporaryPassword);
  });

  it('accepts a typed email; a head needs a course and becomes head of it; an admin can be created', async () => {
    expect((await asAdmin(http().post('/api/v1/admin/staff')).send({ name: 'Prof. Rakesh Bisht', role: 'HEAD' })).status).toBe(422);
    const head = await createStaff({ name: 'Prof. Rakesh Bisht', role: 'HEAD', email: 'Rakesh.Bisht@gehu.ac.in', courseId: org.course.id });
    expect(head.email).toBe('rakesh.bisht@gehu.ac.in');
    expect(await prisma.unitMember.count({ where: { userId: head.id, unitId: org.course.id, memberRole: 'HEAD' } })).toBe(1);
    // A section is not a course.
    expect((await asAdmin(http().post('/api/v1/admin/staff')).send({ name: 'Anita Semwal', role: 'HEAD', courseId: org.secA.id })).status).toBe(404);
    expect(await prisma.user.count({ where: { email: 'anita.semwal@gehu.ac.in' } })).toBe(0);
    const admin2 = await createStaff({ name: 'Exam Cell', role: 'ADMIN', email: 'exam.cell@gehu.ac.in' });
    expect(admin2.role).toBe('ADMIN');
  });

  it('refuses student emails, other domains, bad formats, duplicates and one-word names without an email', async () => {
    const post = (body: Record<string, unknown>) => asAdmin(http().post('/api/v1/admin/staff')).send(body);
    const student = await post({ name: 'Piyush Naula', role: 'FACULTY', email: 'piyushnaula.230111547@gehu.ac.in' });
    expect(student.status).toBe(422);
    expect(student.body.error.code).toBe('ROLE_CATEGORY_LOCKED');
    expect((await post({ name: 'Meera Joshi', role: 'FACULTY', email: 'meera.joshi@gmail.com' })).body.error.code).toBe('NOT_UNIVERSITY_EMAIL');
    expect((await post({ name: 'Meera Joshi', role: 'FACULTY', email: 'meera2.joshi@gehu.ac.in' })).body.error.code).toBe('BAD_EMAIL_FORMAT');
    expect((await post({ name: 'Meera', role: 'FACULTY' })).status).toBe(422);
    expect((await post({ name: 'Meera Joshi', role: 'STUDENT' })).status).toBe(400);

    await createStaff({ name: 'Meera Joshi', role: 'FACULTY' });
    const dup = await post({ name: 'Meera Joshi', role: 'FACULTY' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ACCOUNT_EXISTS');

    // Pending self sign-up with the same address, and a roster row that says "student".
    await createUser(prisma, org.org.id, { email: 'sahil.kumar@gehu.ac.in', status: 'PENDING' });
    expect((await post({ name: 'Sahil Kumar', role: 'FACULTY' })).body.error.message).toMatch(/Pending approvals/);
    await prisma.rosterEntry.create({ data: { orgId: org.org.id, email: 'neha.bhatt@gehu.ac.in', name: 'Neha Bhatt', role: 'STUDENT', sectionId: org.secA.id } });
    expect((await post({ name: 'Neha Bhatt', role: 'FACULTY' })).body.error.code).toBe('ROLE_CATEGORY_LOCKED');
    expect(await prisma.user.count({ where: { email: 'neha.bhatt@gehu.ac.in' } })).toBe(0);
  });

  it('only admins can create staff or issue temporary passwords', async () => {
    const f = await createUser(prisma, org.org.id, { email: 'deepak.joshi@gehu.ac.in', role: 'FACULTY' });
    const s = await createUser(prisma, org.org.id, { email: 'neha.bhatt@gehu.ac.in', sectionId: org.secA.id });
    for (const email of [f.email, s.email]) {
      const { token } = await login(app, email);
      await as(token, http().post('/api/v1/admin/staff')).send({ name: 'Evil Twin', role: 'ADMIN' }).expect(403);
      await as(token, http().post(`/api/v1/admin/users/${adminId}/temp-password`)).expect(403);
    }
    await http().post('/api/v1/admin/staff').send({ name: 'Evil Twin', role: 'ADMIN' }).expect(401);
    expect(await prisma.user.count({ where: { email: 'evil.twin@gehu.ac.in' } })).toBe(0);
  });

  it('classes recorded by a roster import for that email are applied when the account is created', async () => {
    await prisma.conversation.createMany({ data: [{ type: 'SECTION', unitId: org.secA.id, title: 'A' }, { type: 'SECTION', unitId: org.secB.id, title: 'B' }] });
    await prisma.rosterEntry.create({
      data: {
        orgId: org.org.id,
        email: 'meera.joshi@gehu.ac.in',
        name: 'Dr. Meera Joshi',
        role: 'FACULTY',
        // The second pair points at a section that no longer exists: skipped, not fatal.
        extra: { assignments: [{ sectionId: org.secA.id, subjectId: org.subject.id }, { sectionId: '00000000-0000-4000-8000-000000000000', subjectId: org.subject.id }] },
      },
    });
    const c = await createStaff({ name: 'Dr. Meera Joshi', role: 'FACULTY' });
    expect(await prisma.teachingAssignment.findMany({ where: { teacherId: c.id }, select: { sectionId: true } })).toEqual([{ sectionId: org.secA.id }]);
    expect(await prisma.teacherCourse.findMany({ where: { teacherId: c.id }, select: { courseId: true } })).toEqual([{ courseId: org.course.id }]);
    expect(await prisma.unitMember.count({ where: { userId: c.id, unitId: org.secA.id, memberRole: 'TEACHER' } })).toBe(1);
    expect(await prisma.conversationMember.count({ where: { userId: c.id, role: 'MOD' } })).toBe(1);
  });

  it('temporary passwords are random, well-formed and pass the password rule', () => {
    const seen = new Set(Array.from({ length: 200 }, () => generateTempPassword()));
    expect(seen.size).toBe(200);
    for (const p of seen) {
      expect(p).toMatch(TEMP_FORMAT);
      expect(p).toMatch(/\d/);
      expect(p).toMatch(/[A-Za-z]/);
    }
  });
});

describe('first sign-in with the temporary password', () => {
  it('the session can only set a password; afterwards the account works normally', async () => {
    const c = await createStaff({ name: 'Dr. Meera Joshi', role: 'FACULTY' });
    const l = await http().post('/api/v1/auth/login').send({ email: c.email, password: c.temporaryPassword }).expect(200);
    expect(l.body.user).toMatchObject({ accountState: 'PASSWORD_CHANGE', role: 'FACULTY', capabilities: { chat: false, post: false } });
    const temp = l.body.accessToken as string;
    const cookie = (l.headers['set-cookie'] as unknown as string[]).find((x) => x.startsWith('nw_rt='))!.split(';')[0]!;

    // Who am I: yes. Anything else: no, with a code the web app routes on.
    await as(temp, http().get('/api/v1/me')).expect(200);
    for (const [method, path] of [['get', '/api/v1/me/settings'], ['get', '/api/v1/me/badges'], ['get', '/api/v1/me/sessions'], ['post', '/api/v1/me/onboarding/complete'], ['get', '/api/v1/announcements/feed'], ['get', '/api/v1/conversations']] as const) {
      const r = await as(temp, http()[method](path));
      expect([path, r.status, r.body.error?.code]).toEqual([path, 403, 'PASSWORD_CHANGE_REQUIRED']);
    }
    await as(temp, http().post('/api/v1/auth/password/change/start')).send({ currentPassword: c.temporaryPassword, newPassword: NEW_PASSWORD }).expect(403);
    // A refreshed token is just as limited.
    const refreshed = await http().post('/api/v1/auth/refresh').set('Cookie', cookie).expect(200);
    expect(refreshed.body.user.accountState).toBe('PASSWORD_CHANGE');
    await as(refreshed.body.accessToken, http().get('/api/v1/me/settings')).expect(403);

    const set = (body: Record<string, unknown>) => as(temp, http().post('/api/v1/auth/password/initial')).send(body);
    expect((await set({ currentPassword: 'Wrong-pass-1', newPassword: NEW_PASSWORD })).body.error.code).toBe('INVALID_CREDENTIALS');
    expect((await set({ currentPassword: c.temporaryPassword, newPassword: 'short1' })).status).toBe(400);
    expect((await set({ currentPassword: c.temporaryPassword, newPassword: 'nodigitshere' })).status).toBe(400);
    expect((await set({ currentPassword: c.temporaryPassword, newPassword: c.temporaryPassword })).body.error.code).toBe('WEAK_PASSWORD');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: c.id } })).mustChangePassword).toBe(true);

    const done = await set({ currentPassword: c.temporaryPassword, newPassword: NEW_PASSWORD }).expect(200);
    expect(done.body.user).toMatchObject({ accountState: 'ONBOARDING', capabilities: { chat: true, post: true } });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: c.id } });
    expect(u).toMatchObject({ mustChangePassword: false, tempPasswordExpiresAt: null });
    expect(u.passwordChangedAt).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'user.password.initial', entityId: c.id } })).toBe(1);

    // The new token is unrestricted; the temporary password is dead; the new one signs in.
    await as(done.body.accessToken, http().get('/api/v1/me/settings')).expect(200);
    await as(done.body.accessToken, http().post('/api/v1/me/onboarding/complete')).expect(200);
    await http().post('/api/v1/auth/login').send({ email: c.email, password: c.temporaryPassword }).expect(401);
    const again = await http().post('/api/v1/auth/login').send({ email: c.email, password: NEW_PASSWORD }).expect(200);
    expect(again.body.user.accountState).toBe('ACTIVE');
    // Setting it twice is refused, and an ordinary account cannot use this route to skip the email code.
    await as(again.body.accessToken, http().post('/api/v1/auth/password/initial')).send({ currentPassword: NEW_PASSWORD, newPassword: 'Another1Pass' }).expect(409);
  });

  it('a staff admin on a temporary password has no admin powers yet', async () => {
    const c = await createStaff({ name: 'Exam Cell', role: 'ADMIN', email: 'exam.cell@gehu.ac.in' });
    const l = await http().post('/api/v1/auth/login').send({ email: c.email, password: c.temporaryPassword }).expect(200);
    const r = await as(l.body.accessToken, http().get('/api/v1/admin/users'));
    expect([r.status, r.body.error.code]).toEqual([403, 'PASSWORD_CHANGE_REQUIRED']);
    await as(l.body.accessToken, http().post('/api/v1/admin/staff')).send({ name: 'Evil Twin', role: 'ADMIN' }).expect(403);
  });

  it('an expired temporary password cannot sign in; the admin issues a new one', async () => {
    const c = await createStaff({ name: 'Dr. Meera Joshi', role: 'FACULTY' });
    await prisma.user.update({ where: { id: c.id }, data: { tempPasswordExpiresAt: new Date(Date.now() - 1000) } });
    const expired = await http().post('/api/v1/auth/login').send({ email: c.email, password: c.temporaryPassword });
    expect([expired.status, expired.body.error.code]).toEqual([401, 'TEMP_PASSWORD_EXPIRED']);
    // A wrong password still gives the generic error (expiry is not revealed to a guesser).
    expect((await http().post('/api/v1/auth/login').send({ email: c.email, password: 'Guess-1234' })).body.error.code).toBe('INVALID_CREDENTIALS');

    const fresh = await asAdmin(http().post(`/api/v1/admin/users/${c.id}/temp-password`)).expect(200);
    expect(fresh.body.temporaryPassword).toMatch(TEMP_FORMAT);
    expect(fresh.body.temporaryPassword).not.toBe(c.temporaryPassword);
    await http().post('/api/v1/auth/login').send({ email: c.email, password: fresh.body.temporaryPassword }).expect(200);
  });

  it('a session that expires while open cannot set a password with the old temporary one', async () => {
    const c = await createStaff({ name: 'Dr. Meera Joshi', role: 'FACULTY' });
    const { token } = await login(app, c.email, c.temporaryPassword);
    await prisma.user.update({ where: { id: c.id }, data: { tempPasswordExpiresAt: new Date(Date.now() - 1000) } });
    const r = await as(token, http().post('/api/v1/auth/password/initial')).send({ currentPassword: c.temporaryPassword, newPassword: NEW_PASSWORD });
    expect(r.body.error.code).toBe('TEMP_PASSWORD_EXPIRED');
  });

  it('“Forgot password?” by email code also replaces a temporary password', async () => {
    const c = await createStaff({ name: 'Dr. Meera Joshi', role: 'FACULTY' });
    await http().post('/api/v1/auth/password-reset/start').send({ email: c.email, newPassword: NEW_PASSWORD }).expect(202);
    const code = [...mail.testOutbox].reverse().find((m) => m.to === c.email)!.text.match(/\b(\d{6})\b/)![1]!;
    await http().post('/api/v1/auth/password-reset/verify').send({ email: c.email, code, flowId: flows.get(c.email) }).expect(200);
    const l = await http().post('/api/v1/auth/login').send({ email: c.email, password: NEW_PASSWORD }).expect(200);
    expect(l.body.user.accountState).toBe('ONBOARDING');
    await as(l.body.accessToken, http().get('/api/v1/me/settings')).expect(200);
  });
});

describe('new temporary password for existing staff', () => {
  it('signs the person out, kills the old password, clears a lockout and forces a new password', async () => {
    const f = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    const { token } = await login(app, f.email);
    // Lock the account with wrong tries first.
    for (let i = 0; i < 5; i++) await http().post('/api/v1/auth/login').send({ email: f.email, password: 'nope-nope1' });
    expect((await http().post('/api/v1/auth/login').send({ email: f.email, password: PASSWORD })).status).toBe(429);

    const r = await asAdmin(http().post(`/api/v1/admin/users/${f.id}/temp-password`)).expect(200);
    expect(r.headers['cache-control']).toBe('no-store');
    await as(token, http().get('/api/v1/me')).expect(401);
    await http().post('/api/v1/auth/login').send({ email: f.email, password: PASSWORD }).expect(401);
    const l = await http().post('/api/v1/auth/login').send({ email: f.email, password: r.body.temporaryPassword }).expect(200);
    expect(l.body.user.accountState).toBe('PASSWORD_CHANGE');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.temp_password', entityId: f.id } });
    expect(JSON.stringify(audit)).not.toContain(r.body.temporaryPassword);
  });

  it('is refused for students, for yourself and for people in another organisation', async () => {
    const s = await createUser(prisma, org.org.id, { email: 'neha.bhatt@gehu.ac.in', sectionId: org.secA.id });
    const student = await asAdmin(http().post(`/api/v1/admin/users/${s.id}/temp-password`));
    expect([student.status, student.body.error.code]).toEqual([422, 'ROLE_CATEGORY_LOCKED']);
    await asAdmin(http().post(`/api/v1/admin/users/${adminId}/temp-password`)).expect(422);
    const other = await prisma.organization.create({ data: { name: 'Other', emailDomain: 'other.ac.in' } });
    const outsider = await createUser(prisma, other.id, { email: 'some.one@other.ac.in', role: 'FACULTY' });
    await asAdmin(http().post(`/api/v1/admin/users/${outsider.id}/temp-password`)).expect(404);
    await http().post('/api/v1/auth/login').send({ email: s.email, password: PASSWORD }).expect(200);
  });
});

describe('students and staff never mix', () => {
  it('a student cannot be made faculty, head or admin; staff cannot be made students', async () => {
    const s = await createUser(prisma, org.org.id, { email: 'aman.rawat@gehu.ac.in', sectionId: org.secA.id });
    const f = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    const { token } = await login(app, s.email);
    for (const role of ['FACULTY', 'HEAD', 'ADMIN']) {
      const r = await asAdmin(http().patch(`/api/v1/admin/users/${s.id}`)).send({ role, courseId: org.course.id });
      expect([role, r.status, r.body.error.code]).toEqual([role, 422, 'ROLE_CATEGORY_LOCKED']);
    }
    const back = await asAdmin(http().patch(`/api/v1/admin/users/${f.id}`)).send({ role: 'STUDENT', sectionId: org.secA.id });
    expect([back.status, back.body.error.code]).toEqual([422, 'ROLE_CATEGORY_LOCKED']);
    // Nothing changed: role, section, session, audit.
    expect(await prisma.user.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ role: 'STUDENT', roleOverridden: false });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: f.id } })).toMatchObject({ role: 'FACULTY' });
    expect(await prisma.unitMember.count({ where: { userId: s.id, unitId: org.secA.id, memberRole: 'STUDENT' } })).toBe(1);
    expect(await prisma.unitMember.count({ where: { userId: f.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'user.role' } })).toBe(0);
    await as(token, http().get('/api/v1/me')).expect(200);
    // Same-role and section-only updates for a student still work.
    await asAdmin(http().patch(`/api/v1/admin/users/${s.id}`)).send({ role: 'STUDENT', sectionId: org.secB.id }).expect(200);
    expect(await prisma.unitMember.findFirst({ where: { userId: s.id } })).toMatchObject({ unitId: org.secB.id });
  });

  it('sign-up approvals only make students', async () => {
    const p = await createUser(prisma, org.org.id, { email: 'sahil.kumar@gehu.ac.in', status: 'PENDING' });
    for (const role of ['FACULTY', 'HEAD', 'ADMIN']) {
      const r = await asAdmin(http().post(`/api/v1/admin/approvals/${p.id}`)).send({ decision: 'APPROVE', role, courseId: org.course.id, sectionId: org.secA.id });
      expect([role, r.status]).toEqual([role, 400]);
    }
    expect(await prisma.user.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ status: 'PENDING', role: 'STUDENT' });
    // The role may be left out; a section is always needed.
    await asAdmin(http().post(`/api/v1/admin/approvals/${p.id}`)).send({ decision: 'APPROVE' }).expect(422);
    await asAdmin(http().post(`/api/v1/admin/approvals/${p.id}`)).send({ decision: 'APPROVE', sectionId: org.secA.id }).expect(201);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ status: 'ACTIVE', role: 'STUDENT' });
  });

  it('staff cannot sign up: staff-format emails and roster staff rows are refused before any code is sent', async () => {
    const start = (email: string) => http().post('/api/v1/auth/signup/start').send({ name: 'Some One', email, password: 'Secret123' });
    const byFormat = await start('deepak.joshi@gehu.ac.in');
    expect([byFormat.status, byFormat.body.error.code]).toEqual([403, 'STAFF_SIGNUP_CLOSED']);
    // The roster wins over the format in both directions.
    await prisma.rosterEntry.create({ data: { orgId: org.org.id, email: 'oddteacher.230111999@gehu.ac.in', name: 'Odd Teacher', role: 'FACULTY' } });
    expect((await start('oddteacher.230111999@gehu.ac.in')).body.error.code).toBe('STAFF_SIGNUP_CLOSED');
    await prisma.rosterEntry.create({ data: { orgId: org.org.id, email: 'neha.bhatt@gehu.ac.in', name: 'Neha Bhatt', role: 'STUDENT', sectionId: org.secA.id, enrollmentId: '230111523' } });
    await start('neha.bhatt@gehu.ac.in').expect(202);
    expect(mail.testOutbox.map((m) => m.to)).toEqual(['neha.bhatt@gehu.ac.in']);
    expect(await prisma.user.count({ where: { email: { in: ['deepak.joshi@gehu.ac.in', 'oddteacher.230111999@gehu.ac.in'] } } })).toBe(0);
  });

  it('a roster row made staff after the code was sent still cannot finish sign-up as staff', async () => {
    const email = 'piyushnaula.230111547@gehu.ac.in';
    await http().post('/api/v1/auth/signup/start').send({ name: 'P N', email, password: 'Secret123' }).expect(202);
    await prisma.rosterEntry.create({ data: { orgId: org.org.id, email, name: 'P N', role: 'ADMIN' } });
    const code = [...mail.testOutbox].reverse().find((m) => m.to === email)!.text.match(/\b(\d{6})\b/)![1]!;
    const r = await http().post('/api/v1/auth/signup/verify').send({ email, code, flowId: flows.get(email) });
    expect(r.body.error.code).toBe('STAFF_SIGNUP_CLOSED');
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it('roster import refuses rows that would move an account across the line, at preview and at commit', async () => {
    await createUser(prisma, org.org.id, { email: 'piyushnaula.230111547@gehu.ac.in', sectionId: org.secA.id, enrollmentId: '230111547' });
    await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    const csv = [
      'email,name,enrollment_id,role,course,year,section,subject',
      'piyushnaula.230111547@gehu.ac.in,Piyush Naula,,faculty,B.Tech CSE,2023,A,DBMS', // 2 student → staff
      'meera.joshi@gehu.ac.in,Meera Joshi,230111500,student,B.Tech CSE,2023,B,', // 3 staff → student
      'rakesh.bisht@gehu.ac.in,Prof. Rakesh Bisht,,head,B.Tech CSE,,,', // 4 no account yet: placement only
    ].join('\n');
    const v = await asAdmin(http().post('/api/v1/admin/roster/validate')).attach('file', Buffer.from(csv), 'mix.csv').expect(201);
    const row = (n: number) => v.body.rows.find((x: { row: number }) => x.row === n);
    expect(row(2)).toMatchObject({ status: 'invalid', notes: 'This email is a student account. A student cannot become staff.' });
    expect(row(3)).toMatchObject({ status: 'invalid', notes: 'This email is a staff account (faculty). Staff cannot become students.' });
    expect(row(4).status).toBe('valid');

    // Commit-time guard: the account appears between preview and commit.
    await createUser(prisma, org.org.id, { email: 'rakesh.bisht@gehu.ac.in', sectionId: org.secB.id });
    const { RosterService } = await import('../src/modules/admin/roster.service');
    const result = await app.get(RosterService).apply(v.body.id, adminId, org.org.id);
    expect(result).toMatchObject({ roleKept: 1 });
    expect(await prisma.user.findUniqueOrThrow({ where: { email: 'rakesh.bisht@gehu.ac.in' } })).toMatchObject({ role: 'STUDENT' });
    expect(await prisma.rosterEntry.count({ where: { email: 'rakesh.bisht@gehu.ac.in' } })).toBe(0);
    expect(await prisma.unitMember.count({ where: { memberRole: 'HEAD' } })).toBe(0);
  });
});
