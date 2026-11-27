import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { CanvasService } from '../src/modules/canvas/canvas.service';
import { CanvasStore } from '../src/modules/canvas/canvas.store';
import { LiveKitService } from '../src/modules/meetings/livekit.service';
import { FeatureFlagsService } from '../src/policy/feature-flags.service';
import { createApp, createUser, login, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let org: Awaited<ReturnType<typeof seedOrg>>;
let host: Who;
let meetingId: string;
const sockets: Socket[] = [];
type Who = { id: string; token: string; name: string };
const http = () => request(app.getHttpServer());
const auth = (w: { token: string }) => ({ Authorization: `Bearer ${w.token}` });

async function person(
  n: number,
  opts: { sectionId?: string; role?: 'STUDENT' | 'FACULTY'; name?: string } = {},
): Promise<Who> {
  const name = opts.name ?? `Student ${n}`;
  const u = await createUser(prisma, org.org.id, {
    email: `c${n}.23011140${n}@gehu.ac.in`,
    name,
    role: opts.role ?? 'STUDENT',
    sectionId: opts.sectionId,
    enrollmentId: `23011140${n}`,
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
const rect = (
  id: string,
  version: number,
  authorId: string | undefined,
  extra: Record<string, unknown> = {},
) => ({
  id,
  type: 'rectangle',
  version,
  versionNonce: version * 7,
  isDeleted: false,
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  customData: authorId ? { authorId } : undefined,
  ...extra,
});

async function joinBoard(w: Who) {
  const s = await connect(w);
  const r = await ask(s, 'canvas:join', {});
  expect(r.ok).toBe(true);
  return { s, state: r.data };
}

beforeAll(async () => {
  app = await createApp();
  await app.listen(0);
  const lk = app.get(LiveKitService);
  jest.spyOn(lk, 'endRoom').mockResolvedValue(undefined);
  jest.spyOn(lk, 'remove').mockResolvedValue(undefined);
  jest.spyOn(lk, 'participants').mockResolvedValue([]);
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
});
afterEach(async () => {
  while (sockets.length) sockets.pop()!.close();
  await new Promise((r) => setTimeout(r, 150));
});

describe('joining the board', () => {
  it('the Shared canvas switch stops joining and drawing; turning it back on restores the board', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const { s } = await joinBoard(a);
    const flags = app.get(FeatureFlagsService);
    await prisma.featureFlag.create({ data: { key: 'canvas', enabled: false } });
    flags.invalidate();
    expect(await ask(s, 'canvas:update', { elements: [rect('k1', 1, a.id)] })).toMatchObject({
      ok: false,
      error: { code: 'FEATURE_DISABLED' },
    });
    const s2 = await connect(a);
    expect(await ask(s2, 'canvas:join', {})).toMatchObject({
      ok: false,
      error: { code: 'FEATURE_DISABLED' },
    });
    await prisma.featureFlag.update({ where: { key: 'canvas' }, data: { enabled: true } });
    flags.invalidate();
    expect((await ask(s2, 'canvas:join', {})).ok).toBe(true);
  });

  it('only people who may join the meeting get the board; the mode comes from the meeting', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const other = await person(2, { sectionId: org.secB.id });
    const { state } = await joinBoard(a);
    expect(state).toMatchObject({
      meetingId,
      mode: 'DRAW_ALL_EDIT_OWN',
      hostId: host.id,
      seq: 0,
      elements: [],
      blocked: [],
    });
    expect(state.people[a.id]).toBe('Student 1');
    const so = await connect(other);
    expect(await ask(so, 'canvas:join', {})).toMatchObject({
      ok: false,
      error: { code: 'SECTION_RESTRICTED' },
    });
    // Without a successful join the socket cannot write.
    expect(await ask(so, 'canvas:update', { elements: [rect('x1', 1, other.id)] })).toMatchObject({
      ok: false,
    });
  });
});

describe('the server is the judge', () => {
  it('own drawing is accepted and broadcast; a forged author is refused and taken back', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const b = await person(2, { sectionId: org.secA.id });
    const { s: sa } = await joinBoard(a);
    const { s: sb } = await joinBoard(b);
    const seen = next<{
      elements: { id: string; customData: { authorId: string } }[];
      seq: number;
    }>(sb, 'canvas:update');
    const ok = await ask(sa, 'canvas:update', { elements: [rect('e1', 1, a.id)] });
    expect(ok.data).toMatchObject({
      accepted: [{ id: 'e1', version: 1, seq: 1 }],
      reverts: [],
      dropped: false,
    });
    expect((await seen).elements[0]).toMatchObject({ id: 'e1', customData: { authorId: a.id } });

    const forged = await ask(sa, 'canvas:update', { elements: [rect('e2', 1, b.id)] });
    expect(forged.data.accepted).toEqual([]);
    expect(forged.data.reverts[0]).toMatchObject({
      reason: 'BAD_AUTHOR',
      element: { id: 'e2', isDeleted: true },
    });
  });

  it('edit-own mode: changing someone else’s element is reverted to the server copy and the host is told; the host may change it', async () => {
    const a = await person(1, { sectionId: org.secA.id, name: 'Aman Rawat' });
    const b = await person(2, { sectionId: org.secA.id, name: 'Neha Bhatt' });
    const { s: sa } = await joinBoard(a);
    const { s: sb } = await joinBoard(b);
    const { s: sh } = await joinBoard(host);
    await ask(sa, 'canvas:update', { elements: [rect('arrow1', 1, a.id, { type: 'arrow' })] });
    const hostHears = next<{ actorId: string; rejections: { reason: string; ownerId: string }[] }>(
      sh,
      'canvas:rejected',
    );
    const moved = await ask(sb, 'canvas:update', {
      elements: [rect('arrow1', 2, a.id, { type: 'arrow', x: 999 })],
    });
    expect(moved.data.reverts[0]).toMatchObject({
      reason: 'NO_PERMISSION',
      ownerId: a.id,
      element: { id: 'arrow1', version: 1, x: 10 },
    });
    expect(await hostHears).toMatchObject({
      actorId: b.id,
      rejections: [{ reason: 'NO_PERMISSION', ownerId: a.id }],
    });
    // Owner identity can never be rewritten, even by claiming the right owner with a lower version.
    const byHost = await ask(sh, 'canvas:update', {
      elements: [rect('arrow1', 2, a.id, { type: 'arrow', x: 50 })],
    });
    expect(byHost.data.accepted).toHaveLength(1);
    const info = await http()
      .get(`/api/v1/meetings/${meetingId}/canvas/elements/arrow1`)
      .set(auth(host))
      .expect(200);
    expect(info.body).toMatchObject({
      version: 2,
      owner: { name: 'Aman Rawat' },
      lastEditor: { name: 'Dr. Meera Joshi' },
      blockedTries: { count: 1, names: ['Neha Bhatt'] },
    });
    expect(
      (await http().get(`/api/v1/meetings/${meetingId}/canvas/elements/arrow1`).set(auth(a)))
        .status,
    ).toBe(404);
  });

  it('two people changing one element at once: exactly one wins, the other gets the winner’s copy (convergence)', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const { s: sa } = await joinBoard(a);
    const { s: sh } = await joinBoard(host);
    await ask(sa, 'canvas:update', { elements: [rect('box', 1, a.id)] });
    // Everyone full so both may edit; both send version 2 at the same moment.
    await ask(sh, 'canvas:mode', { mode: 'ALL_FULL' });
    const [ra, rh] = await Promise.all([
      ask(sa, 'canvas:update', { elements: [rect('box', 2, a.id, { x: 111 })] }),
      ask(sh, 'canvas:update', { elements: [rect('box', 2, a.id, { x: 222 })] }),
    ]);
    const winners = [ra, rh].filter((r) => r.data.accepted.length === 1);
    const losers = [ra, rh].filter((r) => r.data.reverts.length === 1);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0]!.data.reverts[0]).toMatchObject({ reason: 'STALE', element: { version: 2 } });
    const store = app.get(CanvasStore);
    const board = await prisma.canvasBoard.findUniqueOrThrow({ where: { meetingId } });
    const final = (await store.get(board.id, ['box'])).get('box')!.el as {
      x: number;
      version: number;
    };
    expect(final.version).toBe(2);
    expect(final.x).toBe(losers[0]!.data.reverts[0].element.x); // the loser now shows exactly the server copy
  });

  it('a burst of 12 people drawing at once: every element accepted with a unique seq', async () => {
    const people = await Promise.all(
      Array.from({ length: 12 }, (_, i) => person(10 + i, { sectionId: org.secA.id })),
    );
    const joined = await Promise.all(people.map((p) => joinBoard(p)));
    const acks = await Promise.all(
      joined.map(({ s }, i) =>
        ask(s, 'canvas:update', { elements: [rect(`p${i}`, 1, people[i]!.id)] }),
      ),
    );
    const seqs = acks.map((x) => x.data.accepted[0].seq).sort((x: number, y: number) => x - y);
    expect(seqs).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });

  it('host-only mode and blocking stop drawing; only the host can change either; input is validated', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const { s: sa } = await joinBoard(a);
    const { s: sh } = await joinBoard(host);
    // sa is in the board and the meeting room; sv only in the meeting room (the video view).
    expect(await ask(sa, 'meeting:join', {})).toMatchObject({ ok: true });
    const sv = await connect(a);
    expect(await ask(sv, 'meeting:join', {})).toMatchObject({ ok: true });
    let modeEvents = 0;
    sa.on('canvas:mode', () => modeEvents++);
    const modeSeen = next<{ mode: string }>(sa, 'canvas:mode');
    const videoSeen = next<{ mode: string }>(sv, 'canvas:mode');
    expect(await ask(sa, 'canvas:mode', { mode: 'ALL_FULL' })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    await ask(sh, 'canvas:mode', { mode: 'HOST_ONLY' });
    expect((await modeSeen).mode).toBe('HOST_ONLY');
    expect((await videoSeen).mode).toBe('HOST_ONLY');
    await new Promise((r) => setTimeout(r, 50));
    expect(modeEvents).toBe(1);
    expect((await prisma.meeting.findUniqueOrThrow({ where: { id: meetingId } })).canvasMode).toBe(
      'HOST_ONLY',
    );
    expect(
      (await ask(sa, 'canvas:update', { elements: [rect('n1', 1, a.id)] })).data.reverts[0].reason,
    ).toBe('NO_DRAW_PERMISSION');

    await ask(sh, 'canvas:mode', { mode: 'DRAW_ALL_EDIT_OWN' });
    const blockedSeen = next<{ userId: string; blocked: boolean }>(sa, 'canvas:blocked');
    await ask(sh, 'canvas:block', { userId: a.id });
    expect(await blockedSeen).toMatchObject({ userId: a.id, blocked: true });
    expect(
      (await ask(sa, 'canvas:update', { elements: [rect('n2', 1, a.id)] })).data.reverts[0].reason,
    ).toBe('BLOCKED');
    expect(await ask(sa, 'canvas:block', { userId: host.id })).toMatchObject({ ok: false });
    await ask(sh, 'canvas:unblock', { userId: a.id });
    expect(
      (await ask(sa, 'canvas:update', { elements: [rect('n3', 1, a.id)] })).data.accepted,
    ).toHaveLength(1);

    expect(
      await ask(sa, 'canvas:update', { elements: [{ ...rect('img', 1, a.id), type: 'image' }] }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await ask(sa, 'canvas:update', { elements: [rect('bad id!', 1, a.id)] })).toMatchObject({
      ok: false,
    });
    const evil = await ask(sa, 'canvas:update', {
      elements: [rect('l1', 1, a.id, { link: 'javascript:alert(1)' })],
    });
    expect(evil.data.accepted).toHaveLength(1);
    const board = await prisma.canvasBoard.findUniqueOrThrow({ where: { meetingId } });
    expect(
      ((await app.get(CanvasStore).get(board.id, ['l1'])).get('l1')!.el as { link: unknown }).link,
    ).toBeNull();
  });
});

describe('host tools, persistence and the activity page', () => {
  it('clear hides everything (snapshot saved); undo brings back exactly those; erased items can be restored', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const { s: sa } = await joinBoard(a);
    const { s: sh } = await joinBoard(host);
    await ask(sa, 'canvas:update', { elements: [rect('a1', 1, a.id), rect('a2', 1, a.id)] });
    await ask(sa, 'canvas:update', { elements: [rect('a3', 1, a.id)] });
    await ask(sa, 'canvas:update', { elements: [rect('a3', 2, a.id, { isDeleted: true })] }); // erased by its owner
    expect(await ask(sa, 'canvas:clear', {})).toMatchObject({ ok: false });
    const cleared = await ask(sh, 'canvas:clear', {});
    expect(cleared.data.count).toBe(2);
    const board = await prisma.canvasBoard.findUniqueOrThrow({ where: { meetingId } });
    expect(await prisma.canvasSnapshot.count({ where: { boardId: board.id, kind: 'CLEAR' } })).toBe(
      1,
    );
    const store = app.get(CanvasStore);
    expect(
      [...(await store.get(board.id, ['a1', 'a2'])).values()].every((s) => s.el.isDeleted),
    ).toBe(true);

    // Erased list shows the owner's own erase, not the cleared ones.
    const erased = (
      await http().get(`/api/v1/meetings/${meetingId}/canvas/erased`).set(auth(host)).expect(200)
    ).body;
    expect(erased.map((g: { elementIds: string[] }) => g.elementIds)).toEqual([['a3']]);

    expect((await ask(sh, 'canvas:undo_clear', {})).data.count).toBe(2);
    expect(
      [...(await store.get(board.id, ['a1', 'a2', 'a3'])).values()].map((s) => s.el.isDeleted),
    ).toEqual([false, false, true]);
    expect((await ask(sh, 'canvas:restore', { elementIds: ['a3'] })).data.restored).toBe(1);
    expect(await ask(sh, 'canvas:undo_clear', {})).toMatchObject({ ok: false });
    // Clear and undo are audited (host actions that hide everyone's work).
    const audit = await prisma.auditLog.findMany({
      where: { entityId: board.id },
      orderBy: { at: 'asc' },
      select: { action: true, actorId: true },
    });
    expect(audit).toEqual([
      { action: 'canvas.clear', actorId: host.id },
      { action: 'canvas.undo_clear', actorId: host.id },
    ]);
  });

  it('flush writes a compacted log and the latest elements; activity and stats are host only; the board reloads from Postgres', async () => {
    const a = await person(1, { sectionId: org.secA.id, name: 'Aman Rawat' });
    const b = await person(2, { sectionId: org.secA.id, name: 'Neha Bhatt' });
    const { s: sa } = await joinBoard(a);
    const { s: sb } = await joinBoard(b);
    await ask(sa, 'canvas:update', { elements: [rect('arrow', 1, a.id, { type: 'arrow' })] });
    for (let v = 2; v <= 6; v++)
      await ask(sa, 'canvas:update', {
        elements: [rect('arrow', v, a.id, { type: 'arrow', x: v })],
      }); // a quick drag
    await ask(sb, 'canvas:update', { elements: [rect('arrow', 7, a.id, { type: 'arrow', x: 0 })] }); // not allowed

    const svc = app.get(CanvasService);
    const board = await prisma.canvasBoard.findUniqueOrThrow({ where: { meetingId } });
    await svc.flush(board.id);
    const changes = await prisma.canvasChange.findMany({
      where: { boardId: board.id },
      orderBy: { seq: 'asc' },
    });
    expect(changes.map((c) => c.action)).toEqual(['CREATE', 'UPDATE', 'REJECTED']); // 5 drag updates → last one kept
    expect(changes[1]!.version).toBe(6);
    expect(
      await prisma.canvasElement.findUniqueOrThrow({
        where: { boardId_elementId: { boardId: board.id, elementId: 'arrow' } },
      }),
    ).toMatchObject({ ownerId: a.id, version: 6 });
    expect((await prisma.canvasBoard.findUniqueOrThrow({ where: { id: board.id } })).lastSeq).toBe(
      7,
    );

    const act = (
      await http().get(`/api/v1/meetings/${meetingId}/canvas/activity`).set(auth(host)).expect(200)
    ).body.rows;
    expect(act[0]).toMatchObject({
      badge: 'undone',
      text: 'Neha Bhatt tried to change Aman Rawat’s arrow — no permission',
    });
    expect(
      (
        await http()
          .get(`/api/v1/meetings/${meetingId}/canvas/activity?filter=undone`)
          .set(auth(host))
      ).body.rows,
    ).toHaveLength(1);
    expect(
      (await http().get(`/api/v1/meetings/${meetingId}/canvas/stats`).set(auth(host))).body,
    ).toMatchObject({ changes: 7, elements: 1, erased: 0, undone: 1, blocked: 0 });
    for (const path of ['activity', 'erased', 'stats', 'people'])
      expect(
        (await http().get(`/api/v1/meetings/${meetingId}/canvas/${path}`).set(auth(a))).status,
      ).toBe(404);

    // Lose the live copy (Redis restart): the next join rebuilds it from Postgres.
    await app.get(CanvasStore).drop(board.id);
    const { state } = await joinBoard(a);
    expect(state.seq).toBe(7);
    expect(state.elements).toEqual([expect.objectContaining({ id: 'arrow', version: 6 })]);
  });

  it('ending the meeting flushes, saves a FINAL snapshot and closes the board', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    const { s: sa } = await joinBoard(a);
    await ask(sa, 'canvas:update', { elements: [rect('k1', 1, a.id)] });
    await http().post(`/api/v1/meetings/${meetingId}/end`).set(auth(host)).expect(200);
    const board = await prisma.canvasBoard.findUniqueOrThrow({ where: { meetingId } });
    expect(board.snapshotKey).toMatch(/final/);
    expect(await prisma.canvasSnapshot.count({ where: { boardId: board.id, kind: 'FINAL' } })).toBe(
      1,
    );
    expect(await prisma.canvasElement.count({ where: { boardId: board.id } })).toBe(1);
    expect(await app.get(CanvasStore).isLoaded(board.id)).toBe(false);
    expect(await ask(sa, 'canvas:update', { elements: [rect('k2', 1, a.id)] })).toMatchObject({
      ok: false,
    });
  });

  it('leaving the canvas stops board traffic and writes until the next join', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    await http().post(`/api/v1/meetings/${meetingId}/join-token`).set(auth(a)).expect(200);
    const { s: sh } = await joinBoard(host);
    const { s: sa } = await joinBoard(a);
    expect(await ask(sa, 'canvas:leave', {})).toMatchObject({ ok: true });
    let heard = 0;
    sa.on('canvas:update', () => heard++);
    expect(
      (await ask(sh, 'canvas:update', { elements: [rect('h1', 1, host.id)] })).data.accepted,
    ).toHaveLength(1);
    expect(await ask(sa, 'canvas:update', { elements: [rect('a1', 1, a.id)] })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(heard).toBe(0);
    const back = await ask(sa, 'canvas:join', {});
    expect(back.data.elements.map((e: { id: string }) => e.id)).toEqual(['h1']);
  });

  it('a participant removed from the meeting leaves the board room and cannot draw', async () => {
    const a = await person(1, { sectionId: org.secA.id });
    await http().post(`/api/v1/meetings/${meetingId}/join-token`).set(auth(a)).expect(200);
    const { s: sa } = await joinBoard(a);
    await http()
      .post(`/api/v1/meetings/${meetingId}/participants/${a.id}/remove`)
      .set(auth(host))
      .expect(200);
    await new Promise((r) => setTimeout(r, 100));
    expect(await ask(sa, 'canvas:update', { elements: [rect('r1', 1, a.id)] })).toMatchObject({
      ok: false,
    });
    expect(await ask(sa, 'canvas:join', {})).toMatchObject({
      ok: false,
      error: { code: 'REMOVED_FROM_MEETING' },
    });
  });
});

describe('host opens the canvas → students are asked to open it', () => {
  it('announced once to the meeting room, reported on late join, and withdrawn when the host leaves', async () => {
    const st = await person(1, { sectionId: org.secA.id });
    const student = await connect(st);
    const joined = await ask(student, 'meeting:join', {});
    expect(joined.ok).toBe(true);
    expect(joined.data.hostOnCanvas).toBe(false);

    // A student opening the board announces nothing.
    const events: { open: boolean; hostName: string | null }[] = [];
    student.on('canvas:host_open', (p) => events.push(p));
    const other = await joinBoard(await person(2, { sectionId: org.secA.id }));
    await new Promise((r) => setTimeout(r, 200));
    expect(events).toHaveLength(0);

    const opened = next<{ meetingId: string; open: boolean; hostName: string }>(
      student,
      'canvas:host_open',
    );
    const h = await joinBoard(host);
    expect(await opened).toEqual({ meetingId, open: true, hostName: 'Dr. Meera Joshi' });
    // A second host socket (reconnect, another tab) is not announced again.
    await joinBoard(host);
    await new Promise((r) => setTimeout(r, 200));
    expect(events).toHaveLength(1);

    // Someone joining the meeting now is told straight away.
    const late = await connect(await person(3, { sectionId: org.secA.id }));
    expect((await ask(late, 'meeting:join', {})).data.hostOnCanvas).toBe(true);

    // Only the host leaving the board withdraws the prompt.
    await ask(other.s, 'canvas:leave', {});
    await new Promise((r) => setTimeout(r, 200));
    expect(events).toHaveLength(1);
    const closed = next<{ open: boolean }>(student, 'canvas:host_open');
    await ask(h.s, 'canvas:leave', {});
    expect(await closed).toMatchObject({ meetingId, open: false });
    expect((await ask(late, 'meeting:join', {})).data.hostOnCanvas).toBe(false);
  });
});
