import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { MailService } from '../src/mail/mail.service';
import { createApp, createUser, login, PASSWORD, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let mail: MailService;
let org: Awaited<ReturnType<typeof seedOrg>>;
const http = () => request(app.getHttpServer());

/** Pull the last OTP emailed to an address from the test outbox. */
function lastCode(email: string): string {
  const msg = [...mail.testOutbox].reverse().find((m) => m.to === email);
  const code = msg?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error(`no OTP for ${email}`);
  return code;
}

function cookieOf(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[];
  return raw.find((c) => c.startsWith('nw_rt='))!.split(';')[0]!;
}

beforeAll(async () => {
  app = await createApp();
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
});

describe('sign-up with email OTP + roster match', () => {
  const email = 'piyushnaula.230111547@gehu.ac.in';

  it('rejects non-GEHU and badly formatted emails', async () => {
    const r1 = await http().post('/api/v1/auth/signup/start').send({ name: 'X Y', email: 'x.y@gmail.com', password: 'abcdefg1' });
    expect(r1.status).toBe(400);
    expect(r1.body.error.code).toBe('NOT_UNIVERSITY_EMAIL');
    const r2 = await http().post('/api/v1/auth/signup/start').send({ name: 'X Y', email: 'x2y.z@gehu.ac.in', password: 'abcdefg1' });
    expect(r2.body.error.code).toBe('BAD_EMAIL_FORMAT');
  });

  it('roster student → ACTIVE with role/section from roster, joined to section chat', async () => {
    await prisma.rosterEntry.create({ data: { orgId: org.org.id, email, name: 'Piyush Naula', enrollmentId: '230111547', role: 'STUDENT', sectionId: org.secB.id } });
    const conv = await prisma.conversation.create({ data: { type: 'SECTION', unitId: org.secB.id, title: 'Sec B' } });

    await http().post('/api/v1/auth/signup/start').send({ name: 'Someone Else', email, password: 'Secret123' }).expect(202);
    const res = await http().post('/api/v1/auth/signup/verify').send({ email, code: lastCode(email) }).expect(200);
    expect(res.body).toMatchObject({ rosterMatch: true, role: 'STUDENT', idMismatch: false, firstName: 'Piyush' });

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user).toMatchObject({ status: 'ACTIVE', name: 'Piyush Naula', enrollmentId: '230111547' });
    expect(user.passwordHash).not.toContain('Secret123');
    expect(await prisma.conversationMember.count({ where: { conversationId: conv.id, userId: user.id } })).toBe(1);

    const l = await login(app, email, 'Secret123');
    expect(l.body.user.accountState).toBe('ONBOARDING');
    expect(l.body.user.section.label).toBe('B.Tech CSE · 2023 · B');
  });

  it('roster faculty → ACTIVE teacher with the roster classes, branch and can-teach subject', async () => {
    const staff = 'meera.joshi@gehu.ac.in';
    await prisma.rosterEntry.create({
      data: { orgId: org.org.id, email: staff, name: 'Dr. Meera Joshi', role: 'FACULTY', extra: { assignments: [{ sectionId: org.secA.id, subjectId: org.subject.id }, { sectionId: org.secB.id, subjectId: org.subject.id }] } },
    });
    await http().post('/api/v1/auth/signup/start').send({ name: 'Meera Joshi', email: staff, password: 'Secret123' }).expect(202);
    await http().post('/api/v1/auth/signup/verify').send({ email: staff, code: lastCode(staff) }).expect(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: staff } });
    expect(user).toMatchObject({ status: 'ACTIVE', role: 'FACULTY' });
    expect(await prisma.teachingAssignment.count({ where: { teacherId: user.id } })).toBe(2);
    expect(await prisma.teacherCourse.findMany({ where: { teacherId: user.id }, select: { courseId: true } })).toEqual([{ courseId: org.course.id }]);
    expect(await prisma.teacherSubject.findMany({ where: { teacherId: user.id }, select: { subjectId: true } })).toEqual([{ subjectId: org.subject.id }]);
  });

  it('not in roster → PENDING (FR-3)', async () => {
    await http().post('/api/v1/auth/signup/start').send({ name: 'Kavya Rawat', email: 'kavyarawat.240121088@gehu.ac.in', password: 'Secret123' }).expect(202);
    const res = await http().post('/api/v1/auth/signup/verify').send({ email: 'kavyarawat.240121088@gehu.ac.in', code: lastCode('kavyarawat.240121088@gehu.ac.in') });
    expect(res.body.rosterMatch).toBe(false);
    const l = await login(app, 'kavyarawat.240121088@gehu.ac.in', 'Secret123');
    expect(l.body.user.accountState).toBe('PENDING');
    expect(l.body.user.capabilities).toMatchObject({ chat: false, post: false });
  });

  it('enrollment ID mismatch → flagged for the admin; chat stays on (FR-4)', async () => {
    await prisma.rosterEntry.create({ data: { orgId: org.org.id, email, name: 'Piyush Naula', enrollmentId: '230111574', role: 'STUDENT', sectionId: org.secB.id } });
    await http().post('/api/v1/auth/signup/start').send({ name: 'P N', email, password: 'Secret123' }).expect(202);
    const res = await http().post('/api/v1/auth/signup/verify').send({ email, code: lastCode(email) });
    expect(res.body.idMismatch).toBe(true);
    expect(await prisma.adminFlag.count({ where: { type: 'ID_MISMATCH' } })).toBe(1);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.user.update({ where: { id: user.id }, data: { onboardedAt: new Date() } });
    const me = (await login(app, email, 'Secret123')).body.user;
    expect(me.accountState).toBe('ID_MISMATCH');
    expect(me.capabilities).toEqual({ chat: true, post: false });
  });

  it('weak password and existing account are refused', async () => {
    const weak = await http().post('/api/v1/auth/signup/start').send({ name: 'A B', email, password: 'abcdefgh' });
    expect(weak.status).toBe(400);
    await createUser(prisma, org.org.id, { email });
    const dup = await http().post('/api/v1/auth/signup/start').send({ name: 'A B', email, password: 'abcdefg1' });
    expect(dup.body.error.code).toBe('ACCOUNT_EXISTS');
  });

  it('OTP: wrong code counts down, then locks for 15 minutes; a code works only once', async () => {
    await http().post('/api/v1/auth/signup/start').send({ name: 'A B', email, password: 'abcdefg1' }).expect(202);
    const good = lastCode(email);
    const wrong = good === '000000' ? '111111' : '000000';
    for (let i = 4; i >= 1; i--) {
      const r = await http().post('/api/v1/auth/signup/verify').send({ email, code: wrong });
      expect(r.body.error.code).toBe('OTP_INVALID');
      expect(r.body.error.details.triesLeft).toBe(i);
    }
    const locked = await http().post('/api/v1/auth/signup/verify').send({ email, code: wrong });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('OTP_LOCKED');
    // even the right code is refused while locked
    const still = await http().post('/api/v1/auth/signup/verify').send({ email, code: good });
    expect(still.body.error.code).toBe('OTP_LOCKED');
  });

  it('resend has a cooldown', async () => {
    await http().post('/api/v1/auth/signup/start').send({ name: 'A B', email, password: 'abcdefg1' }).expect(202);
    const r = await http().post('/api/v1/auth/otp/resend').send({ email, purpose: 'SIGNUP' });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('OTP_COOLDOWN');
  });
});

describe('login, lockout, refresh rotation', () => {
  const email = 'aman.rawat@gehu.ac.in';
  beforeEach(async () => {
    await createUser(prisma, org.org.id, { email, role: 'FACULTY' });
  });

  it('wrong password → generic error; 5 wrong → ACCOUNT_LOCKED even with the right password', async () => {
    for (let i = 0; i < 4; i++) {
      const r = await http().post('/api/v1/auth/login').send({ email, password: 'nope-nope1' });
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    const fifth = await http().post('/api/v1/auth/login').send({ email, password: 'nope-nope1' });
    expect(fifth.body.error.code).toBe('ACCOUNT_LOCKED');
    const right = await http().post('/api/v1/auth/login').send({ email, password: PASSWORD });
    expect(right.status).toBe(429);
  });

  it('unknown email gives the same error as a wrong password', async () => {
    const r = await http().post('/api/v1/auth/login').send({ email: 'ghost.user@gehu.ac.in', password: 'whatever1' });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('non-GEHU email is refused with NOT_UNIVERSITY_EMAIL', async () => {
    const r = await http().post('/api/v1/auth/login').send({ email: 'rahul.negi1999@gmail.com', password: 'whatever1' });
    expect(r.body.error.code).toBe('NOT_UNIVERSITY_EMAIL');
  });

  it('blocked account cannot sign in', async () => {
    await prisma.user.update({ where: { email }, data: { status: 'BLOCKED' } });
    const r = await http().post('/api/v1/auth/login').send({ email, password: PASSWORD });
    expect(r.body.error.code).toBe('ACCOUNT_BLOCKED');
  });

  it('refresh rotates the cookie; replaying an old token (after grace) revokes the whole family', async () => {
    const l = await http().post('/api/v1/auth/login').send({ email, password: PASSWORD, remember: true }).expect(200);
    const c1 = cookieOf(l);
    const r1 = await http().post('/api/v1/auth/refresh').set('Cookie', c1).expect(200);
    const c2 = cookieOf(r1);
    expect(c2).not.toBe(c1);
    // Simulate the grace window having passed for the old token.
    await prisma.authSession.updateMany({ where: { replacedBy: { not: null } }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    await http().post('/api/v1/auth/refresh').set('Cookie', c1).expect(401);
    // the legit (newest) token is dead too now
    await http().post('/api/v1/auth/refresh').set('Cookie', c2).expect(401);
  });

  it('concurrent refresh with the same token inside the grace window keeps both tabs signed in', async () => {
    const l = await http().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    const c1 = cookieOf(l);
    const [a, b] = await Promise.all([
      http().post('/api/v1/auth/refresh').set('Cookie', c1),
      http().post('/api/v1/auth/refresh').set('Cookie', c1),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
  });

  it('logout-all kills existing access tokens immediately', async () => {
    const { token } = await login(app, email);
    await http().get('/api/v1/me').set('Authorization', `Bearer ${token}`).expect(200);
    await http().post('/api/v1/auth/logout-all').set('Authorization', `Bearer ${token}`).expect(204);
    await http().get('/api/v1/me').set('Authorization', `Bearer ${token}`).expect(401);
    // and a fresh login works again
    const again = await login(app, email);
    await http().get('/api/v1/me').set('Authorization', `Bearer ${again.token}`).expect(200);
  });

  it('protected routes need a token', async () => {
    const r = await http().get('/api/v1/me');
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('password reset', () => {
  const email = 'meera.joshi@gehu.ac.in';

  it('responds the same for unknown accounts (no enumeration) and sends nothing', async () => {
    await http().post('/api/v1/auth/password-reset/start').send({ email: 'nobody.here@gehu.ac.in', newPassword: 'Newpass123' }).expect(202);
    expect(mail.testOutbox).toHaveLength(0);
  });

  it('resets the password and signs out every other session', async () => {
    await createUser(prisma, org.org.id, { email, role: 'FACULTY' });
    const { token } = await login(app, email);
    await http().post('/api/v1/auth/password-reset/start').send({ email, newPassword: 'Newpass123' }).expect(202);
    await http().post('/api/v1/auth/password-reset/verify').send({ email, code: lastCode(email) }).expect(200);
    await http().get('/api/v1/me').set('Authorization', `Bearer ${token}`).expect(401);
    await http().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(401);
    await http().post('/api/v1/auth/login').send({ email, password: 'Newpass123' }).expect(200);
  });
});

describe('signed-in sessions', () => {
  it('lists my sessions by browser; login ignores a leftover deviceKey from an old client', async () => {
    const email = 'neha.bhatt@gehu.ac.in';
    await createUser(prisma, org.org.id, { email, sectionId: org.secB.id });
    const r = await http()
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36')
      .send({ email, password: PASSWORD, deviceKey: 'old-client-key'.padEnd(40, 'x') })
      .expect(200);
    expect(r.body.user).not.toHaveProperty('devices');
    const list = await http().get('/api/v1/me/sessions').set('Authorization', `Bearer ${r.body.accessToken}`).expect(200);
    expect(list.body).toEqual([expect.objectContaining({ device: 'Chrome · Windows', isCurrent: true })]);
  });

  it('a user cannot see or revoke another user’s sessions (IDOR)', async () => {
    await createUser(prisma, org.org.id, { email: 'owner.one@gehu.ac.in', sectionId: org.secA.id });
    await createUser(prisma, org.org.id, { email: 'other.two@gehu.ac.in', sectionId: org.secA.id });
    const a = await login(app, 'owner.one@gehu.ac.in');
    const b = await login(app, 'other.two@gehu.ac.in');
    const aSessions = await http().get('/api/v1/me/sessions').set('Authorization', `Bearer ${a.token}`).expect(200);
    const bSessions = await http().get('/api/v1/me/sessions').set('Authorization', `Bearer ${b.token}`).expect(200);
    expect(bSessions.body.map((x: { id: string }) => x.id)).not.toContain(aSessions.body[0].id);
    await http().delete(`/api/v1/me/sessions/${aSessions.body[0].id}`).set('Authorization', `Bearer ${b.token}`).expect(404);
    await http().get('/api/v1/me').set('Authorization', `Bearer ${a.token}`).expect(200);
  });
});
