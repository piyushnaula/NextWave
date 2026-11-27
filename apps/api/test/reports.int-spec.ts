import { INestApplication } from '@nestjs/common';
import { PrismaClient, RecordStatus, SessionStatus } from '@prisma/client';
import request from 'supertest';
import { createApp, createUser, login, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let org: Awaited<ReturnType<typeof seedOrg>>;
type Who = { id: string; token: string; name: string };
const http = () => request(app.getHttpServer());
const auth = (w: { token: string }) => ({ Authorization: `Bearer ${w.token}` });
const DAY = 86_400_000;
let n = 0;

async function person(
  opts: { sectionId?: string; role?: 'STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN'; name?: string } = {},
): Promise<Who> {
  n++;
  const name = opts.name ?? `Person ${n}`;
  const u = await createUser(prisma, org.org.id, {
    email: `r${n}.2301116${String(n).padStart(2, '0')}@gehu.ac.in`,
    name,
    role: opts.role ?? 'STUDENT',
    sectionId: opts.sectionId,
    enrollmentId: `2301116${String(n).padStart(2, '0')}`,
  });
  return { id: u.id, token: (await login(app, u.email)).token, name };
}

/** A closed attendance session with records: [student, status, extra?][] */
async function session(opts: {
  sectionId: string;
  subjectId: string;
  teacherId: string;
  status?: SessionStatus;
  daysAgo?: number;
  mode?: 'ROLL_CALL' | 'CSV_IMPORT' | 'MEETING';
  records: [Who, RecordStatus, Record<string, unknown>?][];
}) {
  const opensAt = new Date(Date.now() - (opts.daysAgo ?? 1) * DAY);
  const s = await prisma.attendanceSession.create({
    data: {
      sectionId: opts.sectionId,
      subjectId: opts.subjectId,
      teacherId: opts.teacherId,
      mode: opts.mode ?? 'ROLL_CALL',
      opensAt,
      closesAt: new Date(opensAt.getTime() + 120_000),
      closedAt: new Date(opensAt.getTime() + 120_000),
      status: opts.status ?? 'FINAL',
      rosterCount: opts.records.length,
    },
  });
  await prisma.attendanceRecord.createMany({
    // Roll call / CSV marks are the teacher's; a meeting decides by itself.
    data: opts.records.map(([w, status, extra]) => ({
      sessionId: s.id,
      studentId: w.id,
      status,
      decidedBy: s.mode === 'MEETING' ? ('SYSTEM' as const) : ('TEACHER' as const),
      reasonCodes: s.mode === 'MEETING' ? (status === 'ABSENT' ? ['NO_SHOW'] : []) : [s.mode],
      ...(extra ?? {}),
    })),
  });
  return s;
}

beforeAll(async () => {
  app = await createApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
let teacher: Who;
let other: Who;
let cn: { id: string };
beforeEach(async () => {
  await resetDb(prisma);
  org = await seedOrg(prisma);
  n = 0;
  teacher = await person({ role: 'FACULTY', name: 'Dr. Meera Joshi' });
  other = await person({ role: 'FACULTY', name: 'Ms. Sakshi Pant' });
  cn = await prisma.subject.create({
    data: { orgId: org.org.id, code: 'TCS-505', name: 'Computer Networks', shortName: 'CN' },
  });
  await prisma.teachingAssignment.createMany({
    data: [
      { teacherId: teacher.id, sectionId: org.secB.id, subjectId: org.subject.id },
      { teacherId: other.id, sectionId: org.secB.id, subjectId: cn.id },
    ],
  });
});

describe('appeals', () => {
  it('student appeals an absent record; rules on what can be appealed', async () => {
    const s1 = await person({ sectionId: org.secB.id, name: 'Piyush Naula' });
    const s2 = await person({ sectionId: org.secB.id });
    const fin = await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      records: [
        [s1, 'ABSENT'],
        [s2, 'PRESENT'],
      ],
    });
    const open = await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      status: 'REVIEW',
      mode: 'MEETING',
      daysAgo: 0,
      records: [[s1, 'NOT_MARKED']],
    });
    const old = await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      daysAgo: 20,
      records: [[s1, 'ABSENT']],
    });
    const body = (sessionId: string) => ({
      sessionId,
      reasonCode: 'MARKED_WRONG',
      details: 'I was in the 2nd row the whole class.',
    });

    await http().post('/api/v1/attendance/appeals').set(auth(s2)).send(body(fin.id)).expect(422); // present
    await http().post('/api/v1/attendance/appeals').set(auth(s1)).send(body(open.id)).expect(422); // not decided yet
    await http().post('/api/v1/attendance/appeals').set(auth(s1)).send(body(old.id)).expect(422); // 14-day window
    await http()
      .post('/api/v1/attendance/appeals')
      .set(auth(s1))
      .send({ ...body(fin.id), details: 'x' })
      .expect(400);
    await http()
      .post('/api/v1/attendance/appeals')
      .set(auth(teacher))
      .send(body(fin.id))
      .expect(403);
    const outsider = await person({ sectionId: org.secA.id });
    await http()
      .post('/api/v1/attendance/appeals')
      .set(auth(outsider))
      .send(body(fin.id))
      .expect(404);

    const a = (
      await http().post('/api/v1/attendance/appeals').set(auth(s1)).send(body(fin.id)).expect(201)
    ).body;
    expect(a).toMatchObject({ status: 'OPEN', details: 'I was in the 2nd row the whole class.' });
    await http().post('/api/v1/attendance/appeals').set(auth(s1)).send(body(fin.id)).expect(409); // one per class
    expect(
      await prisma.notification.count({
        where: { userId: teacher.id, data: { path: ['kind'], equals: 'appeal_new' } },
      }),
    ).toBe(1);
    expect(
      (await http().get('/api/v1/me/badges').set(auth(teacher)).expect(200)).body.appeals,
    ).toBe(1);
  });

  it('only the session teacher (or the head) sees and decides; accept changes a FINAL record; one decision wins', async () => {
    const s1 = await person({ sectionId: org.secB.id });
    const fin = await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      records: [[s1, 'ABSENT', { reasonCodes: ['ROLL_CALL'], decidedBy: 'TEACHER' }]],
    });
    const a = (
      await http()
        .post('/api/v1/attendance/appeals')
        .set(auth(s1))
        .send({ sessionId: fin.id, reasonCode: 'LATE', details: 'I came 10 minutes late from Lab 2.' })
        .expect(201)
    ).body;

    expect(
      (await http().get('/api/v1/attendance/appeals').set(auth(other)).expect(200)).body.items,
    ).toHaveLength(0);
    await http()
      .post(`/api/v1/attendance/appeals/${a.id}/decide`)
      .set(auth(other))
      .send({ decision: 'ACCEPT', reply: 'ok fine' })
      .expect(404);

    const list = (
      await http().get('/api/v1/attendance/appeals?view=open').set(auth(teacher)).expect(200)
    ).body;
    expect(list).toMatchObject({ open: 1, decided: 0 });
    expect(list.items[0]).toMatchObject({
      reason: 'I came late but attended',
      session: { subject: 'DBMS', recordStatus: 'ABSENT' },
    });
    expect(list.items[0].evidence).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Marked absent in roll call · class at \d\d:\d\d$/)]),
    );

    await http()
      .post(`/api/v1/attendance/appeals/${a.id}/decide`)
      .set(auth(teacher))
      .send({ decision: 'ACCEPT', reply: '' })
      .expect(400);
    const [x, y] = await Promise.all([
      http()
        .post(`/api/v1/attendance/appeals/${a.id}/decide`)
        .set(auth(teacher))
        .send({ decision: 'ACCEPT', reply: 'Saw you in Lab 2.' }),
      http()
        .post(`/api/v1/attendance/appeals/${a.id}/decide`)
        .set(auth(teacher))
        .send({ decision: 'REJECT', reply: 'No.' }),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    const won = x.status === 200 ? 'ACCEPTED' : 'REJECTED';
    const rec = await prisma.attendanceRecord.findUniqueOrThrow({
      where: { sessionId_studentId: { sessionId: fin.id, studentId: s1.id } },
    });
    if (won === 'ACCEPTED')
      expect(rec).toMatchObject({
        status: 'PRESENT',
        decidedBy: 'APPEAL',
        note: 'Saw you in Lab 2.',
      });
    else expect(rec.status).toBe('REVIEW');
    expect(
      await prisma.auditLog.count({
        where: {
          entityId: fin.id,
          action: { in: ['attendance.appeal.accept', 'attendance.appeal.reject'] },
        },
      }),
    ).toBe(1);
    expect(
      await prisma.notification.count({
        where: {
          userId: s1.id,
          OR: [
            { data: { path: ['kind'], equals: 'appeal_accepted' } },
            { data: { path: ['kind'], equals: 'appeal_rejected' } },
          ],
        },
      }),
    ).toBe(1);

    // The head of the course sees it too.
    const head = await person({ role: 'HEAD' });
    await prisma.unitMember.create({
      data: { unitId: org.course.id, userId: head.id, memberRole: 'HEAD' },
    });
    expect(
      (await http().get('/api/v1/attendance/appeals?view=decided').set(auth(head)).expect(200)).body
        .items,
    ).toHaveLength(1);
  });
});

describe('my attendance', () => {
  it('per-subject maths, plain reasons, appeal state; REVIEW counts as absent, EXCUSED is left out', async () => {
    const me = await person({ sectionId: org.secB.id, name: 'Piyush Naula' });
    const mate = await person({ sectionId: org.secB.id });
    await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      daysAgo: 3,
      records: [
        [me, 'PRESENT'],
        [mate, 'ABSENT'],
      ],
    });
    await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      daysAgo: 2,
      records: [[me, 'EXCUSED', { decidedBy: 'TEACHER', note: 'Medical leave' }]],
    });
    const cnSession = await session({
      sectionId: org.secB.id,
      subjectId: cn.id,
      teacherId: other.id,
      daysAgo: 1,
      status: 'REVIEW',
      mode: 'MEETING',
      records: [[me, 'REVIEW', { reasonCodes: ['NO_CHECK_RESPONSE'] }]],
    });
    await session({
      sectionId: org.secB.id,
      subjectId: cn.id,
      teacherId: other.id,
      status: 'REVIEW',
      mode: 'MEETING',
      daysAgo: 0,
      records: [[me, 'NOT_MARKED']],
    });

    const v = (await http().get('/api/v1/attendance/me').set(auth(me)).expect(200)).body;
    expect(v.summary).toMatchObject({
      present: 1,
      review: 1,
      absent: 0,
      excused: 1,
      total: 2,
      percent: 50,
      excusedNote: 'Medical leave',
      below: true,
    });
    expect(
      v.subjects.map((s: { shortName: string; percent: number; teacher: string }) => [
        s.shortName,
        s.percent,
        s.teacher,
      ]),
    ).toEqual([
      ['DBMS', 100, 'Dr. Meera Joshi'],
      ['CN', 0, 'Ms. Sakshi Pant'],
    ]);
    expect(v.records).toHaveLength(3); // the meeting still deciding (NOT_MARKED) is not listed
    const cnRow = v.records.find((r: { sessionId: string }) => r.sessionId === cnSession.id);
    expect(cnRow).toMatchObject({
      status: 'REVIEW',
      reason: 'Did not answer the presence check',
      appeal: 'CAN',
    });
    expect(v.records.find((r: { status: string }) => r.status === 'PRESENT').reason).toBe(
      'Marked present by your teacher in roll call',
    );

    await http()
      .post('/api/v1/attendance/appeals')
      .set(auth(me))
      .send({ sessionId: cnSession.id, reasonCode: 'NETWORK', details: 'My network dropped in the call.' })
      .expect(201);
    const after = (await http().get('/api/v1/attendance/me').set(auth(me)).expect(200)).body;
    expect(after.summary.openAppeals).toBe(1);
    expect(
      after.records.find((r: { sessionId: string }) => r.sessionId === cnSession.id).appeal,
    ).toBe('OPEN');
    expect(after.appeals[0]).toMatchObject({
      status: 'OPEN',
      title: expect.stringMatching(/^CN · /),
    });

    const csv = await http().get('/api/v1/attendance/me/export.csv').set(auth(me)).expect(200);
    expect(csv.text).toContain('date,time,subject,mode,status,reason,decided_by');
    expect(csv.text.split('\n').filter(Boolean)).toHaveLength(4);
    await http().get('/api/v1/attendance/me').set(auth(teacher)).expect(403);
  });
});

describe('section registers and course reports', () => {
  async function classData() {
    const a = await person({ sectionId: org.secB.id, name: 'Aman Rawat' });
    const b = await person({ sectionId: org.secB.id, name: 'Priya Saklani' });
    const c = await person({ sectionId: org.secB.id, name: 'Piyush Naula' });
    // DBMS: a 4/4, b 1/4, c 4/4 · CN: a 2/2, b 1/2, c 1/2 (c is below in CN only)
    for (let i = 0; i < 4; i++)
      await session({
        sectionId: org.secB.id,
        subjectId: org.subject.id,
        teacherId: teacher.id,
        daysAgo: 10 - i,
        records: [
          [a, 'PRESENT'],
          [b, i === 0 ? 'PRESENT' : 'ABSENT'],
          [c, 'PRESENT'],
        ],
      });
    for (let i = 0; i < 2; i++)
      await session({
        sectionId: org.secB.id,
        subjectId: cn.id,
        teacherId: other.id,
        daysAgo: 5 - i,
        records: [
          [a, 'PRESENT'],
          [b, i ? 'ABSENT' : 'PRESENT'],
          [c, i ? 'ABSENT' : 'PRESENT'],
        ],
      });
    // A REVIEW (not final) session: counts in registers, not in course reports.
    await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      daysAgo: 1,
      status: 'REVIEW',
      records: [
        [a, 'ABSENT'],
        [b, 'ABSENT'],
        [c, 'ABSENT'],
      ],
    });
    return { a, b, c };
  }

  it('My sections: pages back through older classes, 12 at a time', async () => {
    const a = await person({ sectionId: org.secB.id, name: 'Aman Rawat' });
    // 15 classes, oldest first; a is absent only in the oldest one. Minutes apart, all today.
    const ids: string[] = [];
    for (let i = 0; i < 15; i++) {
      const s = await session({
        sectionId: org.secB.id,
        subjectId: org.subject.id,
        teacherId: teacher.id,
        daysAgo: (15 - i) * 0.005,
        records: [[a, i === 0 ? 'ABSENT' : 'PRESENT']],
      });
      ids.push(s.id);
    }
    const get = async (offset?: number) =>
      (
        await http()
          .get(`/api/v1/reports/sections/${org.secB.id}`)
          .query({ subjectId: org.subject.id, ...(offset == null ? {} : { offset }) })
          .set(auth(teacher))
          .expect(200)
      ).body;

    const newest = await get();
    expect(newest.classPage).toEqual({ offset: 0, size: 12, total: 15 });
    expect(newest.classes.map((c: { sessionId: string }) => c.sessionId)).toEqual(ids.slice(3));
    // Totals are the whole semester, not the window.
    expect(newest.rows[0]).toMatchObject({ present: 14, total: 15, percent: 93 });

    const older = await get(12);
    // Clamped to the oldest full window: classes 1–12.
    expect(older.classPage).toEqual({ offset: 3, size: 12, total: 15 });
    expect(older.classes.map((c: { sessionId: string }) => c.sessionId)).toEqual(ids.slice(0, 12));
    expect(older.rows[0].cells[0]).toBe('A');
    expect(older.rows[0]).toMatchObject({ present: 14, total: 15 });

    await http()
      .get(`/api/v1/reports/sections/${org.secB.id}`)
      .query({ subjectId: org.subject.id, offset: -1 })
      .set(auth(teacher))
      .expect(400);
  });

  it('My sections: own assignment only; lowest first; last-12 cells; CSV', async () => {
    const { a, b } = await classData();
    expect(
      (await http().get('/api/v1/reports/assignments').set(auth(teacher)).expect(200)).body,
    ).toEqual([{ sectionId: org.secB.id, subjectId: org.subject.id, label: '2023 · B · DBMS' }]);
    await http()
      .get(`/api/v1/reports/sections/${org.secB.id}?subjectId=${cn.id}`)
      .set(auth(teacher))
      .expect(404);
    const r = (
      await http()
        .get(`/api/v1/reports/sections/${org.secB.id}?subjectId=${org.subject.id}`)
        .set(auth(teacher))
        .expect(200)
    ).body;
    expect(r.stats).toMatchObject({ students: 3, held: 5, below: 1 });
    expect(r.rows[0]).toMatchObject({
      studentId: b.id,
      present: 1,
      total: 5,
      percent: 20,
      below: true,
      cells: ['P', 'A', 'A', 'A', 'A'],
    });
    expect(r.rows.find((x: { studentId: string }) => x.studentId === a.id)).toMatchObject({
      percent: 80,
      below: false,
    });
    const csv = await http()
      .get(`/api/v1/reports/sections/${org.secB.id}/export.csv?subjectId=${org.subject.id}`)
      .set(auth(teacher))
      .expect(200);
    expect(csv.text).toContain('Priya Saklani');
  });

  it('course report: head scope, finalized only, both "below" criteria, limit, filters only narrow', async () => {
    const { b, c } = await classData();
    const head = await person({ role: 'HEAD' });
    await prisma.unitMember.create({
      data: { unitId: org.course.id, userId: head.id, memberRole: 'HEAD' },
    });
    const r = (await http().get('/api/v1/reports/course').set(auth(head)).expect(200)).body;
    expect(r.scope).toMatchObject({ kind: 'COURSE', title: 'B.Tech CSE' });
    // Final sessions only: a 6/6, b 2/6, c 5/6 (CN 1/2 below).
    expect(
      r.belowList.map(
        (x: { name: string; lowestSubject: string; percent: number; overallBelow: boolean }) => [
          x.name,
          x.lowestSubject,
          x.percent,
          x.overallBelow,
        ],
      ),
    ).toEqual([
      ['Priya Saklani', 'DBMS', 25, true],
      ['Piyush Naula', 'CN', 50, false],
    ]);
    expect(r.stats).toMatchObject({ below: 2, students: 3, sessionsFinal: expect.any(Number) });
    expect(r.sections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: '2023 · A', students: 0 }),
        expect.objectContaining({ label: '2023 · B', students: 3, below: 2 }),
      ]),
    );
    expect(
      (
        await http().get('/api/v1/reports/course?limit=60').set(auth(head)).expect(200)
      ).body.belowList.map((x: { studentId: string }) => x.studentId),
    ).toEqual([b.id, c.id]);
    await http().get('/api/v1/reports/course?limit=62').set(auth(head)).expect(400);

    // Faculty: only their own (section, subject) pairs.
    const mine = (await http().get('/api/v1/reports/course').set(auth(teacher)).expect(200)).body;
    expect(mine.scope.kind).toBe('MINE');
    expect(mine.belowList.map((x: { name: string }) => x.name)).toEqual(['Priya Saklani']);
    expect(mine.filters.subjects).toEqual([{ id: org.subject.id, label: 'DBMS' }]);
    await http()
      .get(`/api/v1/reports/course?sectionId=${org.secA.id}`)
      .set(auth(teacher))
      .expect(404);
    await http().get('/api/v1/reports/course').set(auth(c)).expect(403);
  });

  it('nested courses: a branch HOD reads the whole programme; warnings and registers stay in their branch', async () => {
    const { b } = await classData();
    // GEHU → B.Tech → { B.Tech CSE (seed), B.Tech ECE → 2023 → A }, one ECE student absent in a final class.
    const bt = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'COURSE', name: 'B.Tech', shortName: 'B.Tech', path: 'gehu/b-tech', parentId: org.root.id } });
    await prisma.orgUnit.update({ where: { id: org.course.id }, data: { parentId: bt.id } });
    const ece = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'COURSE', name: 'B.Tech ECE', shortName: 'ECE', path: 'gehu/b-tech/ece', parentId: bt.id } });
    const eceYear = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'YEAR', name: '2023', shortName: '2023', path: 'gehu/b-tech/ece/2023', parentId: ece.id } });
    const eceA = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'SECTION', name: 'Section A', shortName: 'A', path: 'gehu/b-tech/ece/2023/a', parentId: eceYear.id } });
    const e = await person({ sectionId: eceA.id, name: 'Esha Negi' });
    await session({ sectionId: eceA.id, subjectId: org.subject.id, teacherId: teacher.id, daysAgo: 2, records: [[e, 'ABSENT']] });
    const head = await person({ role: 'HEAD' });
    await prisma.unitMember.create({ data: { unitId: org.course.id, userId: head.id, memberRole: 'HEAD' } });

    const all = (await http().get('/api/v1/reports/course').set(auth(head)).expect(200)).body;
    expect(all.scope).toEqual({ kind: 'COURSE', title: 'B.Tech (all branches)', canWarn: false });
    expect(all.filters.sections.map((s: { id: string }) => s.id)).toContain(eceA.id);
    expect(all.belowList.map((x: { name: string }) => x.name)).toContain('Esha Negi');
    // Two courses in view → years carry their course.
    expect(all.filters.years.map((y: { label: string }) => y.label).sort()).toEqual(['B.Tech CSE · 2023', 'B.Tech ECE · 2023']);

    // Narrowed to their own branch's year, warning is allowed again.
    const own = (await http().get('/api/v1/reports/course').query({ yearId: org.year.id }).set(auth(head)).expect(200)).body;
    expect(own.scope.canWarn).toBe(true);
    // Warn uses the narrow scope: only their branch's students are warned, never Esha.
    const w = (await http().post('/api/v1/reports/warn').set(auth(head)).send({}).expect(200)).body;
    expect(w.warned).toBeGreaterThanOrEqual(1);
    expect(await prisma.notification.count({ where: { userId: b.id, data: { path: ['kind'], equals: 'low_attendance' } } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: e.id, data: { path: ['kind'], equals: 'low_attendance' } } })).toBe(0);
    // The other branch's register (and with it attendance editing) stays closed.
    await http().get(`/api/v1/reports/sections/${eceA.id}`).query({ subjectId: org.subject.id }).set(auth(head)).expect(404);
  });

  it('warn: recomputed on the server, once per student per day, only in my scope', async () => {
    const { b } = await classData();
    const w = (
      await http()
        .post('/api/v1/reports/warn')
        .set(auth(teacher))
        .send({ sectionId: org.secB.id, subjectId: org.subject.id })
        .expect(200)
    ).body;
    expect(w).toEqual({ warned: 1, skipped: 0 });
    expect(
      await prisma.notification.findFirst({
        where: { userId: b.id, data: { path: ['kind'], equals: 'low_attendance' } },
      }),
    ).toMatchObject({ title: 'DBMS attendance is 20%' });
    expect(
      (
        await http()
          .post('/api/v1/reports/warn')
          .set(auth(teacher))
          .send({ sectionId: org.secB.id, subjectId: org.subject.id })
          .expect(200)
      ).body,
    ).toEqual({ warned: 0, skipped: 1 });
    await http()
      .post('/api/v1/reports/warn')
      .set(auth(teacher))
      .send({ sectionId: org.secB.id, subjectId: cn.id })
      .expect(404);
    await http().post('/api/v1/reports/warn').set(auth(teacher)).send({}).expect(422);
    expect(
      await prisma.auditLog.count({ where: { action: 'reports.warn', actorId: teacher.id } }),
    ).toBe(2);
  });
});

describe('home dashboards', () => {
  it('student: period stats, subjects, today’s timetable with my mark, recent decisions', async () => {
    const me = await person({ sectionId: org.secB.id, name: 'Piyush Naula' });
    const taken = await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      status: 'REVIEW',
      daysAgo: 0,
      records: [[me, 'PRESENT']],
    });
    const dow = ((new Date(Date.now() + 330 * 60_000).getUTCDay() + 6) % 7) + 1;
    await prisma.timetableSlot.createMany({
      data: [
        {
          sectionId: org.secB.id,
          subjectId: org.subject.id,
          teacherId: teacher.id,
          dayOfWeek: dow,
          startTime: '00:00',
          endTime: '23:59',
          mode: 'IN_PERSON',
          roomName: 'Room 204',
        },
        {
          sectionId: org.secB.id,
          subjectId: cn.id,
          teacherId: other.id,
          dayOfWeek: dow,
          startTime: '00:00',
          endTime: '00:01',
          mode: 'LAB',
          roomName: 'Lab 3',
        },
      ],
    });
    const d = (await http().get('/api/v1/me/dashboard?period=week').set(auth(me)).expect(200)).body;
    expect(d.stats).toMatchObject({
      classes: 1,
      present: 1,
      percent: 100,
      openAppeals: 0,
      mustAck: 0,
    });
    expect(d.today.slots).toEqual([
      expect.objectContaining({
        subject: 'DBMS',
        place: 'Room 204',
        status: 'LATER',
        mark: 'PRESENT',
        sessionId: taken.id,
        teacher: 'Dr. Meera Joshi',
      }),
      expect.objectContaining({ subject: 'CN', status: 'DONE', mark: null }),
    ]);
    expect(d.recent[0]).toMatchObject({ subject: 'DBMS', status: 'PRESENT' });
    await http().get('/api/v1/me/dashboard?period=year').set(auth(me)).expect(400);
    await http().get('/api/v1/faculty/dashboard').set(auth(me)).expect(403);
  });

  it('faculty: review queue, appeals age, below-limit in my subjects, class counts, recent sessions', async () => {
    const s1 = await person({ sectionId: org.secB.id, name: 'Rahul Negi' });
    const s2 = await person({ sectionId: org.secB.id, name: 'Kunal Joshi' });
    await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      daysAgo: 0.02,
      records: [
        [s1, 'ABSENT'],
        [s2, 'PRESENT'],
      ],
    });
    const rev = await session({
      sectionId: org.secB.id,
      subjectId: org.subject.id,
      teacherId: teacher.id,
      status: 'REVIEW',
      mode: 'MEETING',
      daysAgo: 0.01,
      records: [
        [s1, 'REVIEW', { reasonCodes: ['NO_CHECK_RESPONSE'] }],
        [s2, 'REVIEW', { reasonCodes: ['NO_CHECK_RESPONSE'] }],
      ],
    });
    await prisma.attendanceAppeal.create({
      data: {
        sessionId: rev.id,
        studentId: s1.id,
        reasonCode: 'OTHER',
        reason: 'My network dropped.',
        createdAt: new Date(Date.now() - 2 * DAY),
      },
    });
    const d = (await http().get('/api/v1/faculty/dashboard').set(auth(teacher)).expect(200)).body;
    expect(d.greetingName).toBe('Dr. Joshi');
    expect(d.stats).toMatchObject({
      review: 2,
      reviewSessions: 1,
      openAppeals: 1,
      oldestAppealH: 48,
      belowLimit: 2,
      sessionsThisWeek: expect.any(Number),
    });
    expect(d.stats.rollCallThisWeek + d.stats.meetingThisWeek).toBe(d.stats.sessionsThisWeek);
    expect(d.reviewQueue.map((r: { name: string }) => r.name).sort()).toEqual([
      'Kunal Joshi',
      'Rahul Negi',
    ]);
    expect(d.insights.map((i: { text: string }) => i.text)).toEqual([
      '1 appeal waiting for more than 1 day.',
    ]);
    expect(d.recent[0]).toMatchObject({
      id: rev.id,
      section: '2023 · B',
      review: 2,
      status: 'REVIEW',
      timeTakenS: null,
    });
  });
});
