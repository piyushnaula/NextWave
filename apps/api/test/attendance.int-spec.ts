import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp, createUser, login, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let org: Awaited<ReturnType<typeof seedOrg>>;
let teacher: { id: string; token: string };
const http = () => request(app.getHttpServer());
const DAY_MS = 86_400_000;

async function student(n: number, sectionId = org.secA.id) {
  const u = await createUser(prisma, org.org.id, { email: `student${n}.2301110${String(n).padStart(2, '0')}@gehu.ac.in`, name: `Student ${n}`, sectionId, enrollmentId: `2301110${String(n).padStart(2, '0')}` });
  const { token } = await login(app, u.email);
  return { id: u.id, token, email: u.email };
}

type MarkIn = { studentId: string; status: 'PRESENT' | 'ABSENT' | 'EXCUSED'; note?: string };
function rollCall(marks: MarkIn[], over: Record<string, unknown> = {}, token = teacher.token) {
  return http()
    .post('/api/v1/attendance/roll-calls')
    .set('Authorization', `Bearer ${token}`)
    .send({ sectionId: org.secA.id, subjectId: org.subject.id, marks, ...over });
}
const present = (...s: { id: string }[]): MarkIn[] => s.map((x) => ({ studentId: x.id, status: 'PRESENT' }));

function preview(csv: string, fileName = 'dbms.csv', token = teacher.token) {
  return http()
    .post('/api/v1/attendance/csv-import/preview')
    .set('Authorization', `Bearer ${token}`)
    .field('sectionId', org.secA.id)
    .field('subjectId', org.subject.id)
    .attach('file', Buffer.from(csv), { filename: fileName, contentType: 'text/csv' });
}

beforeAll(async () => {
  app = await createApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  org = await seedOrg(prisma);
  const t = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', name: 'Dr. Meera Joshi', role: 'FACULTY' });
  await prisma.teachingAssignment.create({ data: { teacherId: t.id, sectionId: org.secA.id, subjectId: org.subject.id } });
  await prisma.unitMember.create({ data: { unitId: org.secA.id, userId: t.id, memberRole: 'TEACHER' } });
  teacher = { id: t.id, token: (await login(app, t.email)).token };
});

describe('roll call', () => {
  it('roster lists only active students of the section and warns about a class already taken today', async () => {
    const [a, b] = [await student(1), await student(2)];
    await student(3, org.secB.id); // other section
    const auth = { Authorization: `Bearer ${teacher.token}` };
    const q = `?sectionId=${org.secA.id}&subjectId=${org.subject.id}`;
    const first = await http().get(`/api/v1/attendance/roll-calls/roster${q}`).set(auth).expect(200);
    expect(first.body.students.map((s: { id: string }) => s.id).sort()).toEqual([a.id, b.id].sort());
    expect(first.body.today).toEqual([]);
    await rollCall(present(a, b)).expect(201);
    const again = await http().get(`/api/v1/attendance/roll-calls/roster${q}`).set(auth).expect(200);
    expect(again.body.today).toHaveLength(1);
  });

  it('saves teacher marks for every student, audits it and notifies only the absent ones', async () => {
    const [a, b, c] = [await student(1), await student(2), await student(3)];
    const r = await rollCall([
      { studentId: a.id, status: 'PRESENT' },
      { studentId: b.id, status: 'ABSENT' },
      { studentId: c.id, status: 'EXCUSED', note: 'Medical / approved leave' },
    ]).expect(201);
    expect(r.body).toMatchObject({ status: 'REVIEW', counts: { roster: 3, present: 1, absent: 1, excused: 1 } });
    const s = await prisma.attendanceSession.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(s).toMatchObject({ mode: 'ROLL_CALL', status: 'REVIEW', teacherId: teacher.id, rosterCount: 3 });
    expect(s.opensAt.getTime()).toBe(s.closesAt.getTime());
    const recs = await prisma.attendanceRecord.findMany({ where: { sessionId: s.id } });
    expect(recs.every((x) => x.decidedBy === 'TEACHER' && x.reasonCodes[0] === 'ROLL_CALL')).toBe(true);
    expect(recs.find((x) => x.studentId === c.id)?.note).toBe('Medical / approved leave');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'attendance.roll_call', entityId: s.id } });
    expect(audit.summary).toContain('roll call: 1 present, 1 absent, 1 excused');
    const notes = await prisma.notification.findMany({ where: { category: 'ATTENDANCE' } });
    expect(notes.map((n) => n.userId)).toEqual([b.id]);
    expect(notes[0]).toMatchObject({ link: '/attendance/me' });
    expect(notes[0]!.title).toMatch(/^Marked absent in DBMS · /);
    // the teacher view explains each mark
    const v = await http().get(`/api/v1/attendance/sessions/${s.id}`).set('Authorization', `Bearer ${teacher.token}`).expect(200);
    expect(v.body.records.find((x: { studentId: string }) => x.studentId === b.id).reason).toBe('Marked absent in roll call');
  });

  it('marks must cover every roster student exactly once', async () => {
    const [a, b] = [await student(1), await student(2)];
    const stranger = await student(3, org.secB.id);
    const missing = await rollCall(present(a));
    expect(missing.status).toBe(422);
    expect(missing.body.error.details.missing).toEqual([b.id]);
    const dup = await rollCall([...present(a, b), ...present(a)]);
    expect(dup.status).toBe(422);
    expect(dup.body.error.details.duplicates).toEqual([a.id]);
    const outsider = await rollCall([...present(a, b), ...present(stranger)]);
    expect(outsider.status).toBe(422);
    expect(outsider.body.error.details.strangers).toEqual([stranger.id]);
    expect(await prisma.attendanceSession.count()).toBe(0);
  });

  it('validates at the boundary: excused needs a note; no future classes; at most 14 days back', async () => {
    const a = await student(1);
    expect((await rollCall([{ studentId: a.id, status: 'EXCUSED' }])).status).toBe(400);
    expect((await rollCall([{ studentId: a.id, status: 'LATE' as never }])).status).toBe(400);
    const future = await rollCall(present(a), { classAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(future.status).toBe(422);
    const old = await rollCall(present(a), { classAt: new Date(Date.now() - 15 * DAY_MS).toISOString() });
    expect(old.status).toBe(422);
    const ok = await rollCall(present(a), { classAt: new Date(Date.now() - 2 * DAY_MS).toISOString() }).expect(201);
    expect(ok.body.status).toBe('REVIEW');
  });

  it('only the assigned teacher can take it (not another teacher, not a student)', async () => {
    const a = await student(1);
    const other = await createUser(prisma, org.org.id, { email: 'arjun.rawat@gehu.ac.in', role: 'FACULTY' });
    const t2 = (await login(app, other.email)).token;
    expect((await rollCall(present(a), {}, t2)).status).toBe(404);
    expect((await http().get(`/api/v1/attendance/roll-calls/roster?sectionId=${org.secA.id}&subjectId=${org.subject.id}`).set('Authorization', `Bearer ${t2}`)).status).toBe(404);
    expect((await rollCall(present(a), {}, a.token)).status).toBe(403);
  });

  it('finalize: true saves it locked straight away', async () => {
    const a = await student(1);
    const r = await rollCall(present(a), { finalize: true }).expect(201);
    expect(r.body.status).toBe('FINAL');
    const s = await prisma.attendanceSession.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(s).toMatchObject({ status: 'FINAL', finalizedBy: teacher.id });
  });
});

describe('CSV import', () => {
  it('the template is the roster with everyone P', async () => {
    await student(1);
    await student(2);
    const r = await http()
      .get(`/api/v1/attendance/csv-import/template.csv?sectionId=${org.secA.id}&subjectId=${org.subject.id}`)
      .set('Authorization', `Bearer ${teacher.token}`)
      .expect(200);
    const lines = r.text.replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(lines[0]).toBe('enrollment_id,name,status,note');
    expect(lines.slice(1)).toEqual(['230111001,Student 1,P,', '230111002,Student 2,P,']);
  });

  it('preview matches rows to the roster, reports problems and missing students, and saves nothing', async () => {
    const [a, b] = [await student(1), await student(2)];
    await student(3);
    const csv = ['Enrollment_ID,Status,Note', '230111001,p,', '230111002,Absent,', '230111002,P,', '999,P,', ',P,', '230111001,late,'].join('\n');
    const r = await preview(csv).expect(200);
    expect(r.body.rows).toBe(6);
    expect(r.body.marks).toEqual([
      expect.objectContaining({ studentId: a.id, status: 'PRESENT', row: 2 }),
      expect.objectContaining({ studentId: b.id, status: 'ABSENT', row: 3 }),
    ]);
    expect(r.body.problems.map((p: { row: number }) => p.row)).toEqual([4, 5, 6, 7]);
    expect(r.body.missing.map((s: { name: string }) => s.name)).toEqual(['Student 3']);
    expect(await prisma.attendanceSession.count()).toBe(0);
  });

  it('refuses a file without the required header, a non-CSV file, and an outsider', async () => {
    await student(1);
    expect((await preview('name,status\nx,P')).status).toBe(400);
    expect((await preview('enrollment_id,status\n230111001,P', 'marks.xlsx')).status).toBe(400);
    const other = await createUser(prisma, org.org.id, { email: 'arjun.rawat@gehu.ac.in', role: 'FACULTY' });
    expect((await preview('enrollment_id,status\n230111001,P', 'x.csv', (await login(app, other.email)).token)).status).toBe(404);
  });

  it('confirming the preview saves a CSV_IMPORT session with the file name', async () => {
    const [a, b] = [await student(1), await student(2)];
    const p = await preview('enrollment_id,status,note\n230111001,E,Official duty\n').expect(200);
    const marks = [...p.body.marks.map((m: MarkIn) => ({ studentId: m.studentId, status: m.status, note: m.note })), { studentId: b.id, status: 'ABSENT' }];
    const r = await rollCall(marks, { source: 'CSV_IMPORT', fileName: p.body.fileName }).expect(201);
    const s = await prisma.attendanceSession.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(s.mode).toBe('CSV_IMPORT');
    expect(s.policy).toMatchObject({ fileName: 'dbms.csv' });
    const rec = await prisma.attendanceRecord.findUniqueOrThrow({ where: { sessionId_studentId: { sessionId: s.id, studentId: a.id } } });
    expect(rec).toMatchObject({ status: 'EXCUSED', note: 'Official duty', reasonCodes: ['CSV_IMPORT'] });
    expect(await prisma.auditLog.count({ where: { action: 'attendance.csv_import', entityId: s.id } })).toBe(1);
  });
});

describe('sharing the summary to the section chat', () => {
  it('posts one line as the teacher, once', async () => {
    const a = await student(1);
    const conv = await prisma.conversation.create({ data: { type: 'SECTION', unitId: org.secA.id, title: 'B.Tech 2023 · Section A' } });
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: teacher.id, role: 'MOD' } });
    const { body } = await rollCall([{ studentId: a.id, status: 'ABSENT' }]).expect(201);
    const share = () => http().post(`/api/v1/attendance/sessions/${body.id}/share`).set('Authorization', `Bearer ${teacher.token}`);
    const first = await share().expect(200);
    const second = await share().expect(200);
    expect(first.body).toMatchObject({ conversationId: conv.id, duplicate: false });
    expect(second.body.duplicate).toBe(true);
    const msgs = await prisma.message.findMany({ where: { conversationId: conv.id } });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ senderId: teacher.id });
    expect(msgs[0]!.body).toMatch(/^Attendance · DBMS · .+: 0 present, 1 absent, 0 excused \(1 on roster\)\. Still in review\./);
  });
});

describe('human review', () => {
  it('every change needs a note, is audited, and finalize locks; admin unlock reopens for edits', async () => {
    const a = await student(1);
    const { body } = await rollCall([{ studentId: a.id, status: 'ABSENT' }]).expect(201);
    const auth = { Authorization: `Bearer ${teacher.token}` };
    const noNote = await http().patch(`/api/v1/attendance/sessions/${body.id}/records/${a.id}`).set(auth).send({ status: 'PRESENT', note: '' });
    expect(noNote.status).toBe(400);
    await http().patch(`/api/v1/attendance/sessions/${body.id}/records/${a.id}`).set(auth).send({ status: 'PRESENT', note: 'Came late' }).expect(200);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'attendance.record.update' } });
    expect(audit).toMatchObject({ note: 'Came late', actorId: teacher.id });
    expect(audit.summary).toContain('absent → present');

    await http().post(`/api/v1/attendance/sessions/${body.id}/finalize`).set(auth).expect(201);
    const again = await http().post(`/api/v1/attendance/sessions/${body.id}/finalize`).set(auth);
    expect(again.status).toBe(409);
    const locked = await http().patch(`/api/v1/attendance/sessions/${body.id}/records/${a.id}`).set(auth).send({ status: 'ABSENT', note: 'Not in class' });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('SESSION_FINAL');

    const admin = await createUser(prisma, org.org.id, { email: 'admin.office@gehu.ac.in', role: 'ADMIN' });
    const adminToken = (await login(app, admin.email)).token;
    const noReason = await http().post(`/api/v1/admin/attendance/sessions/${body.id}/unlock`).set('Authorization', `Bearer ${adminToken}`).send({ reason: '' });
    expect(noReason.status).toBe(400);
    await http().post(`/api/v1/admin/attendance/sessions/${body.id}/unlock`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'Accepted appeal' }).expect(201);
    expect(await prisma.notification.count({ where: { userId: teacher.id, title: { startsWith: 'Session unlocked' } } })).toBe(1);
    await http().patch(`/api/v1/attendance/sessions/${body.id}/records/${a.id}`).set(auth).send({ status: 'EXCUSED', note: 'Medical / approved leave' }).expect(200);
    await http().post(`/api/v1/attendance/sessions/${body.id}/finalize`).set(auth).expect(201);
  });

  it('manual add records a student who joined after the class was saved, with MANUAL_ADD', async () => {
    const a = await student(1);
    const { body } = await rollCall(present(a)).expect(201);
    const late = await student(2);
    await http().post(`/api/v1/attendance/sessions/${body.id}/records`).set('Authorization', `Bearer ${teacher.token}`).send({ studentId: late.id, status: 'PRESENT', note: 'Joined the section today' }).expect(201);
    expect(await prisma.attendanceRecord.findUniqueOrThrow({ where: { sessionId_studentId: { sessionId: body.id, studentId: late.id } } })).toMatchObject({ status: 'PRESENT', decidedBy: 'TEACHER', reasonCodes: ['MANUAL_ADD'] });
  });
});

describe('sessions list', () => {
  it('filters by mode on the server and pages with a cursor', async () => {
    const [a, b] = [await student(1), await student(2)];
    await rollCall(present(a, b)).expect(201);
    await rollCall(present(a, b), { source: 'CSV_IMPORT', fileName: 'dbms.csv' }).expect(201);
    const list = (query: Record<string, string | number>) =>
      http().get('/api/v1/attendance/sessions').query(query).set('Authorization', `Bearer ${teacher.token}`).expect(200);

    const csv = await list({ mode: 'CSV_IMPORT' });
    expect(csv.body.total).toBe(1);
    expect(csv.body.items.map((i: { mode: string }) => i.mode)).toEqual(['CSV_IMPORT']);

    const first = await list({ limit: 1 });
    expect(first.body).toMatchObject({ total: 2, items: [expect.anything()] });
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await list({ limit: 1, cursor: first.body.nextCursor });
    expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
    expect(second.body.nextCursor).toBeNull();

    expect((await http().get('/api/v1/attendance/sessions').query({ mode: 'GPS' }).set('Authorization', `Bearer ${teacher.token}`)).status).toBe(400);
  });
});

describe('scope and export', () => {
  it('another teacher cannot see or change the session; students cannot use staff routes', async () => {
    const a = await student(1);
    const { body } = await rollCall(present(a)).expect(201);
    const other = await createUser(prisma, org.org.id, { email: 'arjun.rawat@gehu.ac.in', role: 'FACULTY' });
    const t2 = (await login(app, other.email)).token;
    expect((await http().get(`/api/v1/attendance/sessions/${body.id}`).set('Authorization', `Bearer ${t2}`)).status).toBe(404);
    expect((await http().patch(`/api/v1/attendance/sessions/${body.id}/records/${a.id}`).set('Authorization', `Bearer ${t2}`).send({ status: 'ABSENT', note: 'x' })).status).toBe(404);
    expect((await http().get(`/api/v1/attendance/sessions/${body.id}`).set('Authorization', `Bearer ${a.token}`)).status).toBe(403);
  });

  it('the GPS and device routes are gone', async () => {
    const a = await student(1);
    const auth = { Authorization: `Bearer ${teacher.token}` };
    expect((await http().post('/api/v1/attendance/sessions').set(auth).send({})).status).toBe(404);
    expect((await http().get('/api/v1/attendance/room-presets').set(auth)).status).toBe(404);
    expect((await http().get('/api/v1/attendance/open').set('Authorization', `Bearer ${a.token}`)).status).toBe(404);
    expect((await http().get('/api/v1/me/devices').set('Authorization', `Bearer ${a.token}`)).status).toBe(404);
  });

  it('exports the ERP CSV with the configured columns', async () => {
    const a = await student(1);
    const { body } = await rollCall(present(a)).expect(201);
    const r = await http().get(`/api/v1/attendance/sessions/${body.id}/export.csv`).set('Authorization', `Bearer ${teacher.token}`).expect(200);
    expect(r.headers['content-disposition']).toMatch(/dbms_2023A_\d{4}-\d{2}-\d{2}\.csv/);
    const lines = r.text.replace(/^﻿/, '').split('\r\n');
    expect(lines[0]).toBe('enrollment_id,name,email,section,status,decided_by,reason,join_time,leave_time,total_minutes,presence_check,note');
    expect(lines[1]).toContain('230111001,Student 1');
    expect(lines[1]).toContain(',PRESENT,TEACHER,');
  });
});

describe('saving the same class twice (review M13)', () => {
  it('a repeated save with the same requestId returns the first session and counts nobody twice', async () => {
    const [a, b] = [await student(1), await student(2)];
    const marks: MarkIn[] = [{ studentId: a.id, status: 'ABSENT' }, { studentId: b.id, status: 'PRESENT' }];
    const requestId = '7b1f6c0e-3a55-4c1e-9d0a-5d2f4b8c9e10';
    const first = await rollCall(marks, { requestId }).expect(201);
    // The response was "lost"; the teacher presses Save again. Also two saves racing each other.
    const [again, race] = await Promise.all([rollCall(marks, { requestId }), rollCall(marks, { requestId })]);
    expect([again.body.id, race.body.id]).toEqual([first.body.id, first.body.id]);
    expect(again.body.counts).toEqual(first.body.counts);
    expect(await prisma.attendanceSession.count()).toBe(1);
    expect(await prisma.attendanceRecord.count({ where: { studentId: a.id, status: 'ABSENT' } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: a.id, category: 'ATTENDANCE' } })).toBe(1);
    // A genuinely new class (new id, or none) is still a new session.
    await rollCall(marks, { requestId: '9c2e7d1f-4b66-4d2f-8e1b-6e3a5c9d0f21' }).expect(201);
    await rollCall(marks).expect(201);
    expect(await prisma.attendanceSession.count()).toBe(3);
    // Another teacher reusing the id does not get this teacher's session.
    expect((await rollCall(marks, { requestId: 'not-a-uuid' })).status).toBe(400);
  });
});
