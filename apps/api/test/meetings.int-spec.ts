import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { AccessToken } from 'livekit-server-sdk';
import { createHash, randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { LiveKitService } from '../src/modules/meetings/livekit.service';
import { createApp, createUser, login, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let org: Awaited<ReturnType<typeof seedOrg>>;
let teacher: Who;
let lk: { participants: jest.SpyInstance; muteMic: jest.SpyInstance; setMicAllowed: jest.SpyInstance; remove: jest.SpyInstance; endRoom: jest.SpyInstance };
type Who = { id: string; token: string; name: string };
const http = () => request(app.getHttpServer());
const auth = (w: { token: string }) => ({ Authorization: `Bearer ${w.token}` });

async function person(n: number, opts: { sectionId?: string; role?: 'STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN'; name?: string } = {}): Promise<Who> {
  const name = opts.name ?? `Student ${n}`;
  const u = await createUser(prisma, org.org.id, { email: `m${n}.23011130${n}@gehu.ac.in`, name, role: opts.role ?? 'STUDENT', sectionId: opts.sectionId, enrollmentId: `23011130${n}` });
  return { id: u.id, token: (await login(app, u.email)).token, name };
}

const create = (as: Who, body: Record<string, unknown>) => http().post('/api/v1/meetings').set(auth(as)).send({ title: 'DBMS · Normalization', access: 'SECTION', unitId: org.secA.id, ...body });
const join = (as: Who, id: string) => http().post(`/api/v1/meetings/${id}/join-token`).set(auth(as));
const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));

/** A webhook signed exactly like LiveKit: JWT (api key/secret) carrying sha256(body). */
async function webhook(body: object, opts: { badSecret?: boolean } = {}) {
  const raw = JSON.stringify(body);
  const at = new AccessToken(process.env.LIVEKIT_API_KEY, opts.badSecret ? 'not-the-secret-not-the-secret' : process.env.LIVEKIT_API_SECRET);
  at.sha256 = createHash('sha256').update(raw).digest('base64');
  return http().post('/api/v1/webhooks/livekit').set('Content-Type', 'application/webhook+json').set('Authorization', await at.toJwt()).send(raw);
}

async function liveMeeting(body: Record<string, unknown> = {}) {
  const m = await create(teacher, body).expect(201);
  await join(teacher, m.body.id).expect(200);
  return m.body.id as string;
}

beforeAll(async () => {
  app = await createApp();
  await app.listen(0);
  const svc = app.get(LiveKitService);
  lk = {
    participants: jest.spyOn(svc, 'participants').mockResolvedValue([]),
    muteMic: jest.spyOn(svc, 'muteMic').mockResolvedValue(1),
    setMicAllowed: jest.spyOn(svc, 'setMicAllowed').mockResolvedValue(undefined),
    remove: jest.spyOn(svc, 'remove').mockResolvedValue(undefined),
    endRoom: jest.spyOn(svc, 'endRoom').mockResolvedValue(undefined),
  };
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  org = await seedOrg(prisma);
  for (const s of Object.values(lk)) s.mockClear();
  teacher = await person(9, { role: 'FACULTY', name: 'Dr. Meera Joshi' });
  await prisma.teachingAssignment.create({ data: { teacherId: teacher.id, sectionId: org.secA.id, subjectId: org.subject.id } });
  await prisma.unitMember.create({ data: { unitId: org.secA.id, userId: teacher.id, memberRole: 'TEACHER' } });
});

describe('creating meetings', () => {
  it('faculty may host their own sections and invite-only meetings, nothing wider', async () => {
    const ok = await create(teacher, {}).expect(201);
    expect(ok.body.status).toBe('SCHEDULED'); // starts when the host joins
    const m = await prisma.meeting.findUniqueOrThrow({ where: { id: ok.body.id } });
    expect(m).toMatchObject({ subjectId: org.subject.id, access: 'SECTION' }); // the only subject they teach there
    expect(m.mediaRoomName).toMatch(/^nw-[0-9a-f]{24}$/);
    expect(await prisma.conversation.count({ where: { meetingId: ok.body.id, type: 'MEETING' } })).toBe(1);
    expect((await create(teacher, { unitId: org.secB.id })).status).toBe(403);
    expect((await create(teacher, { access: 'COURSE', unitId: org.course.id })).status).toBe(403);
    expect((await create(teacher, { access: 'ORG', unitId: undefined })).status).toBe(403);
    const s = await person(1, { sectionId: org.secA.id });
    expect((await create(s, {})).status).toBe(403);
  });

  it('validates input at the boundary', async () => {
    expect((await create(teacher, { title: 'x' })).status).toBe(400);
    expect((await create(teacher, { access: 'INVITE', unitId: undefined, inviteeIds: [] })).status).toBe(400);
    expect((await create(teacher, { startsAt: new Date(Date.now() - 3600_000).toISOString() })).status).toBe(400);
    expect((await create(teacher, { durationMin: 45 })).status).toBe(400);
    const other = await prisma.organization.create({ data: { name: 'Else', emailDomain: 'else.edu' } });
    const foreign = await createUser(prisma, other.id, { email: 'x@else.edu' });
    expect((await create(teacher, { access: 'INVITE', unitId: undefined, inviteeIds: [foreign.id] })).status).toBe(400);
  });

  it('a scheduled meeting gets a reminder job; cancelling removes the meeting (host only, before it starts)', async () => {
    const s = await person(1, { sectionId: org.secA.id });
    const later = new Date(Date.now() + 2 * 3600_000).toISOString();
    const m = await create(teacher, { startsAt: later }).expect(201);
    expect((await http().delete(`/api/v1/meetings/${m.body.id}`).set(auth(s))).status).toBe(404);
    await http().delete(`/api/v1/meetings/${m.body.id}`).set(auth(teacher)).expect(200);
    expect(await prisma.meeting.count()).toBe(0);
    const live = await liveMeeting();
    expect((await http().delete(`/api/v1/meetings/${live}`).set(auth(teacher))).status).toBe(409);
  });
});

describe('joining (access matrix)', () => {
  it('students wait for the host; the host starts it and the class is told', async () => {
    const s = await person(1, { sectionId: org.secA.id });
    const m = await create(teacher, {}).expect(201);
    const early = await join(s, m.body.id);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('MEETING_NOT_STARTED');
    const host = await join(teacher, m.body.id).expect(200);
    expect(host.body).toMatchObject({ role: 'host', identity: teacher.id, micAllowed: true, meeting: { status: 'LIVE' } });
    const hc = claims(host.body.token);
    expect(hc).toMatchObject({ sub: teacher.id, name: 'Dr. Meera Joshi', video: { roomAdmin: false, canPublishData: true, canUpdateOwnMetadata: false } });
    expect(hc.video.canPublishSources).toEqual(expect.arrayContaining(['camera', 'microphone', 'screen_share']));
    const note = await prisma.notification.findFirst({ where: { userId: s.id, category: 'MEETING' } });
    expect(note).toMatchObject({ title: 'DBMS · Normalization has started', link: `/meetings/${m.body.id}/room` });
  });

  it('own section in (counted), other section out even with the id, invitees in as guests, other org 404', async () => {
    const id = await liveMeeting();
    const own = await person(1, { sectionId: org.secA.id });
    const other = await person(2, { sectionId: org.secB.id });
    const guest = await person(3, { sectionId: org.secB.id });
    await prisma.meetingInvite.create({ data: { meetingId: id, userId: guest.id } });

    const t = await join(own, id).expect(200);
    expect(t.body.role).toBe('participant');
    const sc = claims(t.body.token);
    expect(sc).toMatchObject({ sub: own.id, name: 'Student 1', video: { roomAdmin: false, canPublishData: false, canUpdateOwnMetadata: false } });
    expect(sc.video.canPublishSources.sort()).toEqual(['camera', 'microphone']); // no screen share for students
    expect(JSON.parse(sc.metadata)).toEqual({ role: 'participant', inRoster: true });

    const denied = await join(other, id);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('SECTION_RESTRICTED');
    // The "not allowed in" page names who the class is for (not a placeholder).
    expect(denied.body.error.details.audience).toMatch(/·/);
    expect((await join(guest, id)).body.role).toBe('guest');

    const elsewhere = await prisma.organization.create({ data: { name: 'Else', emailDomain: 'else.edu' } });
    const fu = await createUser(prisma, elsewhere.id, { email: 'y@else.edu' });
    const foreign = { id: fu.id, token: (await login(app, fu.email)).token, name: 'x' };
    expect((await join(foreign, id)).status).toBe(404);
  });

  it('invite-only: only invitees; course meetings reach every section of the course', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const b = await person(2, { sectionId: org.secB.id });
    const inv = await liveMeeting({ access: 'INVITE', unitId: undefined, inviteeIds: [b.id] });
    expect((await join(a, inv)).body.error.code).toBe('NOT_INVITED');
    expect((await join(b, inv)).body.role).toBe('participant');

    const head = await person(8, { role: 'HEAD', name: 'HOD CSE' });
    await prisma.unitMember.create({ data: { unitId: org.course.id, userId: head.id, memberRole: 'HEAD' } });
    const c = await create(head, { access: 'COURSE', unitId: org.course.id }).expect(201);
    await join(head, c.body.id).expect(200);
    for (const s of [a, b]) expect((await join(s, c.body.id)).body.role).toBe('participant');
  });
});

describe('nested courses (design 08)', () => {
  it('a branch HOD can open a whole-course meeting for the parent programme; sections stay branch-only', async () => {
    // GEHU → B.Tech → { B.Tech CSE (seed: 2023 → A, B), B.Tech ECE → 2023 → A }
    const bt = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'COURSE', name: 'B.Tech', shortName: 'B.Tech', path: 'gehu/b-tech', parentId: org.root.id } });
    await prisma.orgUnit.update({ where: { id: org.course.id }, data: { parentId: bt.id } });
    const ece = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'COURSE', name: 'B.Tech ECE', shortName: 'ECE', path: 'gehu/b-tech/ece', parentId: bt.id } });
    const eceYear = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'YEAR', name: '2023', shortName: '2023', path: 'gehu/b-tech/ece/2023', parentId: ece.id } });
    const eceA = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'SECTION', name: 'Section A', shortName: 'A', path: 'gehu/b-tech/ece/2023/a', parentId: eceYear.id } });
    const head = await person(8, { role: 'HEAD', name: 'HOD CSE' });
    await prisma.unitMember.create({ data: { unitId: org.course.id, userId: head.id, memberRole: 'HEAD' } });
    const eceStudent = await person(10, { sectionId: eceA.id });

    const opts = (await http().get('/api/v1/meetings/options').set(auth(head)).expect(200)).body;
    expect(opts.courses.map((c: { id: string }) => c.id).sort()).toEqual([bt.id, org.course.id].sort());
    expect(opts.sections.map((s: { sectionId: string }) => s.sectionId)).not.toContain(eceA.id);

    const m = await create(head, { access: 'COURSE', unitId: bt.id }).expect(201);
    await join(head, m.body.id).expect(200); // the host starts it
    expect((await join(eceStudent, m.body.id)).body.role).toBe('participant');
    // Sections of another branch and other branches as a whole stay closed; faculty never get course meetings.
    expect((await create(head, { access: 'SECTION', unitId: eceA.id })).status).toBe(403);
    expect((await create(head, { access: 'COURSE', unitId: ece.id })).status).toBe(403);
    expect((await create(teacher, { access: 'COURSE', unitId: bt.id })).status).toBe(403);
  });
});

describe('host controls', () => {
  it('remove → banned from rejoining; non-hosts cannot use controls', async () => {
    const id = await liveMeeting();
    const s = await person(1, { sectionId: org.secA.id });
    const s2 = await person(2, { sectionId: org.secA.id });
    await join(s, id).expect(200);
    expect((await http().post(`/api/v1/meetings/${id}/participants/${s.id}/remove`).set(auth(s2))).status).toBe(404);
    await http().post(`/api/v1/meetings/${id}/participants/${s.id}/remove`).set(auth(teacher)).expect(200);
    expect(lk.remove).toHaveBeenCalledWith(expect.stringMatching(/^nw-/), s.id);
    // Review H5: the class chat goes with the room (they used to keep reading and posting).
    const chat = await prisma.conversation.findUniqueOrThrow({ where: { meetingId: id } });
    expect((await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: chat.id, userId: s.id } } })).removedAt).not.toBeNull();
    expect((await http().get(`/api/v1/conversations/${chat.id}/messages`).set(auth(s))).status).not.toBe(200);
    expect((await http().get(`/api/v1/conversations/${chat.id}/messages`).set(auth(s2))).status).not.toBe(200); // never joined
    const again = await join(s, id);
    expect(again.status).toBe(403);
    expect(again.body.error.code).toBe('REMOVED_FROM_MEETING');
    expect(await prisma.auditLog.count({ where: { action: 'meeting.remove' } })).toBe(1);
    expect((await http().post(`/api/v1/meetings/${id}/participants/${teacher.id}/remove`).set(auth(teacher))).status).toBe(400);
  });

  it('mute all locks student mics (token loses the microphone) until the host allows a person', async () => {
    const id = await liveMeeting();
    const s = await person(1, { sectionId: org.secA.id });
    await http().post(`/api/v1/meetings/${id}/mics`).set(auth(teacher)).send({ lock: true }).expect(200);
    const locked = await join(s, id).expect(200);
    expect(locked.body.micAllowed).toBe(false);
    expect(claims(locked.body.token).video.canPublishSources).toEqual(['camera']);
    await http().post(`/api/v1/meetings/${id}/participants/${s.id}/allow-mic`).set(auth(teacher)).expect(200);
    expect(lk.setMicAllowed).toHaveBeenCalledWith(expect.any(String), s.id, true);
    const allowed = await join(s, id).expect(200);
    expect(allowed.body.micAllowed).toBe(true);
    await http().post(`/api/v1/meetings/${id}/participants/${s.id}/mute`).set(auth(teacher)).expect(200);
    expect(lk.muteMic).toHaveBeenCalledWith(expect.any(String), s.id);
  });

  it('end for all is idempotent, closes the room and refuses later joins', async () => {
    const id = await liveMeeting();
    const s = await person(1, { sectionId: org.secA.id });
    expect((await http().post(`/api/v1/meetings/${id}/end`).set(auth(s))).status).toBe(404);
    expect((await http().post(`/api/v1/meetings/${id}/end`).set(auth(teacher)).expect(200)).body.already).toBe(false);
    expect((await http().post(`/api/v1/meetings/${id}/end`).set(auth(teacher)).expect(200)).body.already).toBe(true);
    expect(lk.endRoom).toHaveBeenCalledTimes(1);
    expect((await join(s, id)).body.error.code).toBe('MEETING_ENDED');
    expect((await join(teacher, id)).body.error.code).toBe('MEETING_ENDED');
  });
});

describe('webhooks, presence, lists', () => {
  it('only correctly signed webhooks count; replays are ignored; minutes are computed from join/leave', async () => {
    const id = await liveMeeting();
    const s = await person(1, { sectionId: org.secA.id });
    const room = (await prisma.meeting.findUniqueOrThrow({ where: { id } })).mediaRoomName;
    const t0 = Math.floor(Date.now() / 1000);
    const joined = { event: 'participant_joined', id: 'EV_join_1', createdAt: String(t0), room: { name: room }, participant: { identity: s.id } };
    expect((await webhook(joined, { badSecret: true })).status).toBe(401);
    expect((await http().post('/api/v1/webhooks/livekit').set('Content-Type', 'application/webhook+json').send(JSON.stringify(joined))).status).toBe(401);
    expect(await prisma.meetingPresenceEvent.count()).toBe(0);

    expect((await webhook(joined)).status).toBe(200);
    expect((await webhook(joined)).status).toBe(200); // LiveKit retries: same event id
    expect(await prisma.meetingPresenceEvent.count({ where: { userId: s.id, event: 'JOIN' } })).toBe(1);
    // Tampered body with a valid-looking header is refused (signature covers the bytes).
    const lie = { ...joined, id: 'EV_x', participant: { identity: teacher.id } };
    const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);
    at.sha256 = createHash('sha256').update(JSON.stringify(joined)).digest('base64');
    expect((await http().post('/api/v1/webhooks/livekit').set('Content-Type', 'application/webhook+json').set('Authorization', await at.toJwt()).send(JSON.stringify(lie))).status).toBe(401);

    expect((await http().get('/api/v1/meetings').set(auth(s))).body.live[0]).toMatchObject({ id, liveCount: 1, rosterCount: 1, myRole: 'participant' });
    const people = (await http().get(`/api/v1/meetings/${id}/people`).set(auth(teacher)).expect(200)).body;
    expect(people.find((p: { userId: string }) => p.userId === s.id)).toMatchObject({ inRoster: true, online: true, reconnected: false });
    expect((await http().get(`/api/v1/meetings/${id}/people`).set(auth(s))).status).toBe(404);

    // An empty room closing during class time is not the end of the class (host stepped out).
    expect((await webhook({ event: 'room_finished', id: 'EV_room_0', createdAt: String(t0), room: { name: room } })).status).toBe(200);
    expect((await prisma.meeting.findUniqueOrThrow({ where: { id } })).status).toBe('LIVE');

    // 20 minutes in; after the planned 55 minutes the room empties and the meeting ends there.
    await prisma.meeting.update({ where: { id }, data: { startedAt: new Date((t0 - 60 * 60) * 1000) } });
    await prisma.meetingPresenceEvent.updateMany({ where: { userId: s.id }, data: { at: new Date((t0 - 55 * 60) * 1000) } });
    expect((await webhook({ event: 'participant_left', id: 'EV_left_1', createdAt: String(t0 - 35 * 60), room: { name: room }, participant: { identity: s.id } })).status).toBe(200);
    expect((await webhook({ event: 'room_finished', id: 'EV_room_1', createdAt: String(t0), room: { name: room } })).status).toBe(200);
    const ended = (await http().get('/api/v1/meetings').set(auth(s))).body.ended[0];
    expect(ended).toMatchObject({ id, status: 'ENDED', myMinutes: 20, meetingMinutes: 60 });
  });

  it('lists: students only see their class and invitations; reminders toggle; ics download', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const b = await person(2, { sectionId: org.secB.id });
    const later = new Date(Date.now() + 26 * 3600_000).toISOString();
    const m = await create(teacher, { startsAt: later, title: 'DBMS doubt session' }).expect(201);
    expect((await http().get('/api/v1/meetings').set(auth(a))).body.upcoming.map((x: { title: string }) => x.title)).toEqual(['DBMS doubt session']);
    expect((await http().get('/api/v1/meetings').set(auth(b))).body.upcoming).toEqual([]);
    expect((await http().get(`/api/v1/meetings/${m.body.id}`).set(auth(b))).status).toBe(403);

    await http().post(`/api/v1/meetings/${m.body.id}/reminder`).set(auth(a)).expect(200);
    expect((await http().get('/api/v1/meetings').set(auth(a))).body.upcoming[0].reminderOn).toBe(true);
    expect((await http().post(`/api/v1/meetings/${m.body.id}/reminder`).set(auth(b))).status).toBe(403);
    await http().delete(`/api/v1/meetings/${m.body.id}/reminder`).set(auth(a)).expect(200);

    const ics = await http().get(`/api/v1/meetings/${m.body.id}/calendar.ics`).set(auth(a)).expect(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.text).toContain('SUMMARY:DBMS doubt session');
    expect((await http().get(`/api/v1/meetings/${m.body.id}/calendar.ics`).set(auth(b))).status).toBe(403);
  });

  it('the meeting chat is for people who joined', async () => {
    const id = await liveMeeting();
    const a = await person(1, { sectionId: org.secA.id });
    const chatId = (await prisma.conversation.findUniqueOrThrow({ where: { meetingId: id } })).id;
    const say = (w: Who) => http().post(`/api/v1/conversations/${chatId}/messages`).set(auth(w)).send({ clientMsgId: randomUUID(), body: 'Is BCNF always lossless?' });
    expect((await say(a)).status).toBe(404);
    await join(a, id).expect(200);
    await say(a).expect(201);
    expect((await http().get('/api/v1/conversations').set(auth(a))).body).toEqual([]); // not listed in Chat
    expect(await prisma.notification.count({ where: { userId: teacher.id, category: 'CHAT' } })).toBe(0);
  });
});

describe('old tokens cannot get around the host', () => {
  it('the join webhook kicks banned people, re-locks mics and refuses to revive an ended meeting', async () => {
    const id = await liveMeeting();
    const s = await person(1, { sectionId: org.secA.id });
    const s2 = await person(2, { sectionId: org.secA.id });
    const room = (await prisma.meeting.findUniqueOrThrow({ where: { id } })).mediaRoomName;
    const joinedEv = (who: string, n: string) => ({ event: 'participant_joined', id: `EV_${n}`, createdAt: String(Math.floor(Date.now() / 1000)), room: { name: room }, participant: { identity: who } });

    await http().post(`/api/v1/meetings/${id}/participants/${s.id}/remove`).set(auth(teacher)).expect(200);
    lk.remove.mockClear();
    expect((await webhook(joinedEv(s.id, 'b1'))).status).toBe(200);
    expect(lk.remove).toHaveBeenCalledWith(room, s.id);
    expect(await prisma.auditLog.count({ where: { action: 'meeting.ban_enforced' } })).toBe(1);

    await http().post(`/api/v1/meetings/${id}/mics`).set(auth(teacher)).send({ lock: true }).expect(200);
    lk.setMicAllowed.mockClear();
    expect((await webhook(joinedEv(s2.id, 'm1'))).status).toBe(200);
    expect(lk.setMicAllowed).toHaveBeenCalledWith(room, s2.id, false);

    await http().post(`/api/v1/meetings/${id}/end`).set(auth(teacher)).expect(200);
    lk.endRoom.mockClear();
    lk.remove.mockClear();
    expect((await webhook(joinedEv(s2.id, 'e1'))).status).toBe(200);
    expect(lk.remove).toHaveBeenCalledWith(room, s2.id);
    expect(lk.endRoom).toHaveBeenCalledWith(room);
  });

  it('tokens are short-lived', async () => {
    const id = await liveMeeting();
    const s = await person(1, { sectionId: org.secA.id });
    const c = claims((await join(s, id).expect(200)).body.token);
    expect(c.exp - c.nbf).toBeLessThanOrEqual(15 * 60);
  });
});

describe('room sockets', () => {
  const connect = (token: string) =>
    new Promise<Socket>((resolve, reject) => {
      const { port } = app.getHttpServer().address() as AddressInfo;
      const sock = io(`http://127.0.0.1:${port}`, { path: '/socket.io', transports: ['websocket'], auth: { token }, forceNew: true });
      sock.on('connect', () => resolve(sock));
      sock.on('connect_error', reject);
    });

  it('meeting:join is access checked; hands go to the room; removed people cannot raise one', async () => {
    const id = await liveMeeting();
    const s = await person(1, { sectionId: org.secA.id });
    const other = await person(2, { sectionId: org.secB.id });
    const [host, ss, so] = [await connect(teacher.token), await connect(s.token), await connect(other.token)];
    try {
      expect(await host.timeout(5000).emitWithAck('meeting:join', { meetingId: id })).toMatchObject({ ok: true, data: { role: 'host', hands: [] } });
      expect(await so.timeout(5000).emitWithAck('meeting:join', { meetingId: id })).toMatchObject({ ok: false, error: { code: 'SECTION_RESTRICTED' } });
      expect(await so.timeout(5000).emitWithAck('meeting:hand', { meetingId: id, up: true })).toMatchObject({ ok: false });
      expect((await ss.timeout(5000).emitWithAck('meeting:join', { meetingId: id })).ok).toBe(true);
      const seen = new Promise<{ userId: string; up: boolean; name: string }>((r) => host.once('meeting:hand', r));
      await ss.timeout(5000).emitWithAck('meeting:hand', { meetingId: id, up: true });
      expect(await seen).toMatchObject({ userId: s.id, name: 'Student 1', up: true });
      const removed = new Promise<{ reason: string }>((r) => ss.once('meeting:ended', r));
      await http().post(`/api/v1/meetings/${id}/participants/${s.id}/remove`).set(auth(teacher)).expect(200);
      expect(await removed).toMatchObject({ reason: 'removed' });
      await new Promise((r) => setTimeout(r, 100));
      expect(await ss.timeout(5000).emitWithAck('meeting:hand', { meetingId: id, up: true })).toMatchObject({ ok: false });
    } finally {
      for (const x of [host, ss, so]) x.close();
      await new Promise((r) => setTimeout(r, 250));
    }
  });
});
