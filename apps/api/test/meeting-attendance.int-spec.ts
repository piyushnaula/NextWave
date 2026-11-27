import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { LiveKitService } from '../src/modules/meetings/livekit.service';
import { JobRegistry } from '../src/queue/job-registry';
import { Q } from '../src/queue/queues';
import { createApp, createUser, login, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let org: Awaited<ReturnType<typeof seedOrg>>;
let host: Who;
let meetingId: string;
let participants: jest.SpyInstance;
const sockets: Socket[] = [];
type Who = { id: string; token: string; name: string };
const http = () => request(app.getHttpServer());
const auth = (w: { token: string }) => ({ Authorization: `Bearer ${w.token}` });
const MIN = 60_000;

async function person(
  n: number,
  opts: { sectionId?: string; role?: 'STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN'; name?: string } = {},
): Promise<Who> {
  const name = opts.name ?? `Student ${n}`;
  const u = await createUser(prisma, org.org.id, {
    email: `m${n}.23011150${n}@gehu.ac.in`,
    name,
    role: opts.role ?? 'STUDENT',
    sectionId: opts.sectionId,
    enrollmentId: `23011150${n}`,
  });
  return { id: u.id, token: (await login(app, u.email)).token, name };
}

function connect(w: Who): Promise<Socket> {
  const { port } = app.getHttpServer().address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const s = io(`http://127.0.0.1:${port}`, {
      path: '/socket.io',
      transports: ['websocket'],
      auth: { token: w.token },
      forceNew: true,
    });
    s.on('connect', () => {
      sockets.push(s);
      resolve(s);
    });
    s.on('connect_error', reject);
  });
}
// Acks are loosely typed on purpose: these tests assert on the payload shapes the client sees.
const ask = (s: Socket, ev: string, body: object) =>
  s.timeout(5000).emitWithAck(ev, { meetingId, ...body });
const next = <T>(s: Socket, ev: string) => new Promise<T>((r) => s.once(ev, r));
const inCall = (...ws: Who[]) =>
  participants.mockResolvedValue(ws.map((w) => ({ identity: w.id })));
const events = (w: Who, ...pairs: ['JOIN' | 'LEAVE', number][]) =>
  prisma.meetingPresenceEvent.createMany({
    data: pairs.map(([event, minAgo]) => ({
      meetingId,
      userId: w.id,
      event,
      at: new Date(Date.now() - minAgo * MIN),
    })),
  });
const take = (
  body: Partial<{
    presenceCheck: boolean;
    answerS: number;
    leftEarlyPct: number;
    shortStayMin: number;
    showGuests: boolean;
  }> = {},
) =>
  http()
    .post(`/api/v1/meetings/${meetingId}/attendance`)
    .set(auth(host))
    .send({
      presenceCheck: true,
      answerS: 60,
      leftEarlyPct: 70,
      shortStayMin: 40,
      showGuests: true,
      ...body,
    });
const view = (w: Who = host) => http().get(`/api/v1/meetings/${meetingId}/attendance`).set(auth(w));
const statusOf = async (w: Who) =>
  (await view()).body.rows.find((r: { studentId: string }) => r.studentId === w.id);

beforeAll(async () => {
  app = await createApp();
  await app.listen(0);
  const lk = app.get(LiveKitService);
  jest.spyOn(lk, 'endRoom').mockResolvedValue(undefined);
  jest.spyOn(lk, 'remove').mockResolvedValue(undefined);
  participants = jest.spyOn(lk, 'participants').mockResolvedValue([]);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  org = await seedOrg(prisma);
  host = await person(9, { role: 'FACULTY', name: 'Dr. Meera Joshi' });
  await prisma.teachingAssignment.create({
    data: { teacherId: host.id, sectionId: org.secA.id, subjectId: org.subject.id },
  });
  await prisma.unitMember.create({
    data: { unitId: org.secA.id, userId: host.id, memberRole: 'TEACHER' },
  });
  const m = await http()
    .post('/api/v1/meetings')
    .set(auth(host))
    .send({ title: 'DBMS · Normalization', access: 'SECTION', unitId: org.secA.id })
    .expect(201);
  meetingId = m.body.id;
  await http().post(`/api/v1/meetings/${meetingId}/join-token`).set(auth(host)).expect(200);
  // The class started 40 minutes ago.
  await prisma.meeting.update({
    where: { id: meetingId },
    data: { startedAt: new Date(Date.now() - 40 * MIN) },
  });
  participants.mockResolvedValue([]);
});
afterEach(async () => {
  while (sockets.length) sockets.pop()!.close();
  await new Promise((r) => setTimeout(r, 150));
});

describe('taking attendance', () => {
  it('only the host of a live single-section class may take it', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const other = await person(7, { role: 'FACULTY' });
    await http()
      .post(`/api/v1/meetings/${meetingId}/attendance`)
      .set(auth(a))
      .send({ presenceCheck: true, answerS: 60, leftEarlyPct: 70, shortStayMin: 40 })
      .expect(403);
    await http()
      .post(`/api/v1/meetings/${meetingId}/attendance`)
      .set(auth(other))
      .send({ presenceCheck: true, answerS: 60, leftEarlyPct: 70, shortStayMin: 40 })
      .expect(404);
    await take({ answerS: 45 }).expect(400);
    await view(a).expect(403);
    await view(other).expect(404);

    const org2 = await http()
      .post('/api/v1/meetings')
      .set(auth(host))
      .send({ title: 'Project review', access: 'INVITE', inviteeIds: [a.id] })
      .expect(201);
    await http().post(`/api/v1/meetings/${org2.body.id}/join-token`).set(auth(host)).expect(200);
    const r = await http()
      .post(`/api/v1/meetings/${org2.body.id}/attendance`)
      .set(auth(host))
      .send({ presenceCheck: false, answerS: 60, leftEarlyPct: 70, shortStayMin: 40 })
      .expect(422);
    expect(r.body.error.code).toBe('ATTENDANCE_NOT_AVAILABLE');
  });

  it('snapshot + "I’m here": every rule, guests shown but never counted or stored', async () => {
    const answers = await person(1, { sectionId: org.secA.id, name: 'Kriti Tiwari' });
    const silent = await person(2, { sectionId: org.secA.id, name: 'Nitin Rautela' });
    const leftEarly = await person(3, { sectionId: org.secA.id, name: 'Pooja Negi' });
    const never = await person(4, { sectionId: org.secA.id, name: 'Manish Rana' });
    const flaky = await person(5, { sectionId: org.secA.id, name: 'Arjun Bisht' });
    const guest = await person(6, { sectionId: org.secB.id, name: 'Neha Bhatt' });
    await events(answers, ['JOIN', 40]);
    await events(silent, ['JOIN', 40]);
    await events(leftEarly, ['JOIN', 40], ['LEAVE', 30]);
    await events(flaky, ['JOIN', 40], ['LEAVE', 0.2]); // dropped 12 s ago: reconnecting
    await events(guest, ['JOIN', 20]);
    inCall(host, answers, silent, guest);

    const sa = await connect(answers);
    const sl = await connect(leftEarly);
    expect((await ask(sa, 'meeting:join', {})).ok).toBe(true);
    expect((await ask(sl, 'meeting:join', {})).ok).toBe(true);
    const prompt = next<{ checkId: string; deadlineAt: string }>(sa, 'meeting:presence_check');
    const started = (await take()).body;
    expect(started).toMatchObject({
      runNo: 1,
      withCheck: true,
      rosterCount: 5,
      inCall: 3,
      notInCall: 2,
      neverJoined: 1,
      guests: 1,
      answered: 0,
      decidedAt: null,
    });
    const p = await prompt;
    expect(p.checkId).toBe(started.checkId);

    // Rejoining mid-check shows the prompt again; answering is idempotent; not-in-call people cannot answer.
    expect((await ask(sa, 'meeting:join', {})).data.presence).toMatchObject({
      checkId: started.checkId,
      answered: false,
    });
    const sh = await connect(host);
    const hostHears = next<{ answered: number; name: string }>(sh, 'meeting:presence_answer');
    const ok = await ask(sa, 'meeting:presence_ok', { checkId: started.checkId });
    expect(ok).toMatchObject({ ok: true, data: { duplicate: false } });
    expect(await hostHears).toMatchObject({ answered: 1, name: 'Kriti Tiwari' });
    expect(
      (await ask(sa, 'meeting:presence_ok', { checkId: started.checkId })).data.duplicate,
    ).toBe(true);
    expect(await ask(sl, 'meeting:presence_ok', { checkId: started.checkId })).toMatchObject({
      ok: false,
      error: { code: 'NOT_IN_SNAPSHOT' },
    });
    expect((await ask(sa, 'meeting:join', {})).data.presence.answered).toBe(true);

    // Finalize must wait for the check.
    await http()
      .post(`/api/v1/attendance/sessions/${started.sessionId}/finalize`)
      .set(auth(host))
      .expect(409);

    const done = next(sa, 'meeting:presence_done');
    const stopped = (
      await http()
        .post(`/api/v1/meetings/${meetingId}/attendance/checks/${started.checkId}/stop`)
        .set(auth(host))
        .expect(200)
    ).body;
    expect(stopped.decidedAt).not.toBeNull();
    await done;
    expect(await ask(sa, 'meeting:presence_ok', { checkId: started.checkId })).toMatchObject({
      ok: false,
      error: { code: 'CHECK_CLOSED' },
    });

    const v = (await view().expect(200)).body;
    expect(v.counts).toEqual({
      roster: 5,
      present: 1,
      review: 3,
      absent: 1,
      excused: 0,
      guests: 1,
    });
    const row = (w: Who) => v.rows.find((r: { studentId: string }) => r.studentId === w.id);
    expect(row(answers)).toMatchObject({
      status: 'PRESENT',
      presenceCheck: 'ANSWERED',
      totalMinutes: 40,
    });
    expect(row(answers).answeredInS).toBeGreaterThanOrEqual(0);
    expect(row(silent)).toMatchObject({
      status: 'REVIEW',
      reasonCodes: ['NO_CHECK_RESPONSE'],
      presenceCheck: 'MISSED',
    });
    expect(row(leftEarly)).toMatchObject({
      status: 'REVIEW',
      reasonCodes: ['SHORT_STAY'],
      totalMinutes: 10,
    });
    expect(row(never)).toMatchObject({ status: 'ABSENT', reasonCodes: ['NO_SHOW'], segments: [] });
    expect(row(flaky)).toMatchObject({ status: 'REVIEW', reasonCodes: ['RECONNECTING'] });
    expect(row(guest)).toMatchObject({ status: 'GUEST', meta: '2023 · B' });
    expect(row(silent).reason).toBe('In the call at the check but did not tap “I’m here”.');
    expect(v.rules).toMatchObject({
      withCheck: true,
      answerS: 60,
      leftEarlyPct: 70,
      shortStayMin: 40,
      reconnectGraceS: 30,
    });
    expect(v.window.snapshotPct).toBeGreaterThan(95);
    expect(await prisma.attendanceRecord.count({ where: { studentId: guest.id } })).toBe(0);

    // CSV goes through the shared exporter: roster only.
    const csv = await http()
      .get(`/api/v1/attendance/sessions/${started.sessionId}/export.csv`)
      .set(auth(host))
      .expect(200);
    expect(csv.text).toContain('230111501');
    expect(csv.text).not.toContain('230111506');
  });

  it('“Run again” recomputes system decisions only; teacher decisions stay; one session per meeting', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const b = await person(2, { sectionId: org.secA.id });
    await events(a, ['JOIN', 40]);
    await events(b, ['JOIN', 40]);
    inCall(host, a, b);
    const run1 = (await take({ presenceCheck: true })).body;
    await http()
      .post(`/api/v1/meetings/${meetingId}/attendance/checks/${run1.checkId}/stop`)
      .set(auth(host))
      .expect(200);
    expect((await statusOf(a)).status).toBe('REVIEW');
    // Teacher decides b; a stays with the system.
    await http()
      .patch(`/api/v1/attendance/sessions/${run1.sessionId}/records/${b.id}`)
      .set(auth(host))
      .send({ status: 'EXCUSED', note: 'Network issue reported' })
      .expect(200);

    const run2 = (await take({ presenceCheck: false })).body;
    expect(run2).toMatchObject({ runNo: 2, sessionId: run1.sessionId });
    expect(run2.decidedAt).not.toBeNull(); // no pop-up: decided straight away
    expect(await statusOf(a)).toMatchObject({
      status: 'PRESENT',
      decidedBy: 'SYSTEM',
      presenceCheck: 'NOT_ASKED',
    });
    expect(await statusOf(b)).toMatchObject({ status: 'EXCUSED', decidedBy: 'TEACHER' });
    expect(await prisma.attendanceSession.count({ where: { meetingId } })).toBe(1);
  });

  it('two hosts clicks at once: exactly one run starts', async () => {
    inCall(host);
    const [x, y] = await Promise.all([take(), take()]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    expect(await prisma.presenceCheck.count({ where: { meetingId } })).toBe(1);
  });

  it('deadline passed while nobody was looking: decided on the next read; finalize locks it for good', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    await events(a, ['JOIN', 40]);
    inCall(host, a);
    const run = (await take({ answerS: 30 })).body;
    await prisma.presenceCheck.update({
      where: { id: run.checkId },
      data: { deadlineAt: new Date(Date.now() - 5000) },
    });
    expect((await view().expect(200)).body.check.decidedAt).not.toBeNull();
    expect((await statusOf(a)).status).toBe('REVIEW');

    await http()
      .post(`/api/v1/attendance/sessions/${run.sessionId}/finalize`)
      .set(auth(host))
      .expect(201);
    const again = await take({ presenceCheck: false }).expect(409);
    expect(again.body.error.code).toBe('SESSION_FINAL');
    // Ending the class later never changes a FINAL session.
    await http().post(`/api/v1/meetings/${meetingId}/end`).set(auth(host)).expect(200);
    expect((await statusOf(a)).status).toBe('REVIEW');
    expect((await view()).body.canEdit).toBe(false);
  });

  it('ending the class decides a running check and recomputes with the full class time', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const late = await person(2, { sectionId: org.secA.id });
    await events(a, ['JOIN', 40]);
    inCall(host, a);
    const sa = await connect(a);
    await ask(sa, 'meeting:join', {});
    const run = (await take()).body;
    await ask(sa, 'meeting:presence_ok', { checkId: run.checkId });
    // Someone joins after the snapshot, then the host ends the class.
    await prisma.meetingPresenceEvent.create({
      data: {
        meetingId,
        userId: late.id,
        event: 'JOIN',
        at: new Date(new Date(run.startedAt).getTime() + 200),
      },
    });
    await new Promise((r) => setTimeout(r, 300));
    await http().post(`/api/v1/meetings/${meetingId}/end`).set(auth(host)).expect(200);
    const check = await prisma.presenceCheck.findUniqueOrThrow({ where: { id: run.checkId } });
    expect(check.decidedAt).not.toBeNull();
    expect(await statusOf(a)).toMatchObject({ status: 'PRESENT', presenceCheck: 'ANSWERED' });
    expect(await statusOf(late)).toMatchObject({ status: 'REVIEW', reasonCodes: ['LATE_JOIN'] });
    const audit = await prisma.auditLog.findMany({
      where: { entityId: run.sessionId },
      select: { action: true },
    });
    expect(audit.map((x) => x.action)).toEqual(
      expect.arrayContaining(['attendance.meeting.snapshot', 'attendance.meeting.decide']),
    );
  });

  it('the head of the course can read and edit; an admin can read', async () => {
    const head = await person(8, { role: 'HEAD', name: 'Prof. Head' });
    await prisma.unitMember.create({
      data: { unitId: org.course.id, userId: head.id, memberRole: 'HEAD' },
    });
    const admin = await person(7, { role: 'ADMIN' });
    inCall(host);
    await take({ presenceCheck: false }).expect(201);
    expect((await view(head).expect(200)).body.canEdit).toBe(true);
    expect((await view(admin).expect(200)).body.canEdit).toBe(false);
  });
});

describe('worker jobs', () => {
  it('the deadline job waits until the run is due, then decides it once', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    await events(a, ['JOIN', 40]);
    inCall(host, a);
    const run = (await take({ answerS: 30 })).body;
    const jobs = app.get(JobRegistry);
    await expect(
      jobs.run(Q.attendance, 'presence-decide', { checkId: run.checkId }),
    ).rejects.toThrow('not due');
    await prisma.presenceCheck.update({
      where: { id: run.checkId },
      data: { deadlineAt: new Date(Date.now() - 5000) },
    });
    await expect(
      jobs.run(Q.attendance, 'presence-decide', { checkId: run.checkId }),
    ).resolves.toEqual({ decided: true });
    await expect(
      jobs.run(Q.attendance, 'presence-decide', { checkId: run.checkId }),
    ).resolves.toEqual({ decided: false });
  });
});

describe('after-class pack', () => {
  async function drawnBoard(student: Who) {
    const board = await prisma.canvasBoard.create({ data: { meetingId, lastSeq: 5 } });
    const el = (id: string, owner: string, type: string, extra: object = {}) => ({
      boardId: board.id,
      elementId: id,
      ownerId: owner,
      updatedBy: owner,
      type,
      version: 2,
      data: { id, type, version: 2, isDeleted: false, x: 0, y: 0, ...extra },
    });
    await prisma.canvasElement.createMany({
      data: [
        el('box', host.id, 'rectangle'),
        el('t1', host.id, 'text', { text: 'weak entities' }),
        el('s1', student.id, 'freedraw', { isDeleted: true }),
      ],
    });
    const at = new Date();
    await prisma.canvasChange.createMany({
      data: [
        {
          boardId: board.id,
          seq: 1,
          elementId: 'box',
          actorId: host.id,
          action: 'CREATE',
          version: 1,
          at,
        },
        {
          boardId: board.id,
          seq: 2,
          elementId: 't1',
          actorId: host.id,
          action: 'CREATE',
          version: 1,
          at,
        },
        {
          boardId: board.id,
          seq: 3,
          elementId: 's1',
          actorId: student.id,
          action: 'CREATE',
          version: 1,
          at,
        },
        {
          boardId: board.id,
          seq: 4,
          elementId: 'box',
          actorId: student.id,
          action: 'REJECTED',
          version: 2,
          reason: 'NO_PERMISSION',
          at,
        },
        {
          boardId: board.id,
          seq: 5,
          elementId: 's1',
          actorId: student.id,
          action: 'DELETE',
          version: 2,
          at,
        },
      ],
    });
  }

  it('teachers get the glance, students the board only; other sections and removed people get nothing', async () => {
    const a = await person(1, { sectionId: org.secA.id, name: 'Aman Rawat' });
    const removed = await person(2, { sectionId: org.secA.id });
    const outsider = await person(3, { sectionId: org.secB.id });
    await events(a, ['JOIN', 40]);
    inCall(host, a);
    await take({ presenceCheck: false }).expect(201);
    await drawnBoard(a);
    await http().get(`/api/v1/meetings/${meetingId}/recap`).set(auth(a)).expect(409); // still live
    await http()
      .post(`/api/v1/meetings/${meetingId}/participants/${removed.id}/remove`)
      .set(auth(host))
      .expect(200);
    await http().post(`/api/v1/meetings/${meetingId}/end`).set(auth(host)).expect(200);

    const mine = (
      await http().get(`/api/v1/meetings/${meetingId}/recap`).set(auth(host)).expect(200)
    ).body;
    expect(mine.isTeacher).toBe(true);
    expect(mine.glance).toMatchObject({ present: 1, roster: 2, drawers: 2, undone: 1 });
    expect(mine.replay.steps.map((x: { label: string }) => x.label)).toEqual([
      'Empty board',
      '#1 You drew a box',
      '#2 You wrote text “weak entities”',
      '#3 Aman Rawat drew a stroke',
      '#5 Aman Rawat erased a stroke',
    ]);
    expect(mine.replay.elements.every((e: { isDeleted: boolean }) => e.isDeleted === false)).toBe(
      true,
    );
    expect(mine.pack).toMatchObject({
      title: 'DBMS · Normalization — class notes',
      highlights: 'weak entities',
    });

    const theirs = (
      await http().get(`/api/v1/meetings/${meetingId}/recap`).set(auth(a)).expect(200)
    ).body;
    expect(theirs).toMatchObject({ isTeacher: false, glance: null });
    expect(theirs.replay.steps[3].label).toBe('#3 You drew a stroke');
    await http().get(`/api/v1/meetings/${meetingId}/recap`).set(auth(outsider)).expect(403);
    await http().get(`/api/v1/meetings/${meetingId}/recap`).set(auth(removed)).expect(403);
  });

  it('the pack is posted to the section chat once, with the recap link and the board’s own words', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const conv = await prisma.conversation.create({
      data: {
        type: 'SECTION',
        unitId: org.secA.id,
        title: '2023 · Section A',
        shortTitle: 'Section A',
        createdById: host.id,
      },
    });
    await drawnBoard(a);
    await http().post(`/api/v1/meetings/${meetingId}/end`).set(auth(host)).expect(200);
    const jobs = app.get(JobRegistry);
    expect(await jobs.run(Q.maintenance, 'recap-post', { meetingId })).toEqual({ posted: true });
    expect(await jobs.run(Q.maintenance, 'recap-post', { meetingId })).toEqual({ posted: false });
    const msgs = await prisma.message.findMany({ where: { conversationId: conv.id } });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ type: 'SYSTEM' });
    expect(msgs[0]!.body).toContain(`/meetings/${meetingId}/recap`);
    expect(msgs[0]!.body).toContain('Highlights: weak entities');
    expect(
      (await http().get(`/api/v1/meetings/${meetingId}/recap`).set(auth(a)).expect(200)).body.pack,
    ).toMatchObject({ posted: true, conversationTitle: '2023 · Section A' });
  });
});
