import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { MessagesService } from '../src/modules/chat/messages.service';
import { createApp, createUser, login, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let org: Awaited<ReturnType<typeof seedOrg>>;
const http = () => request(app.getHttpServer());
type Who = { id: string; token: string; name: string };
const auth = (w: { token: string }) => ({ Authorization: `Bearer ${w.token}` });

async function person(n: number, opts: { sectionId?: string; role?: 'STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN'; name?: string } = {}): Promise<Who> {
  const name = opts.name ?? `Student ${n}`;
  const u = await createUser(prisma, org.org.id, { email: `p${n}.23011120${n}@gehu.ac.in`, name, role: opts.role ?? 'STUDENT', sectionId: opts.sectionId, enrollmentId: `23011120${n}` });
  return { id: u.id, token: (await login(app, u.email)).token, name };
}

/** Section chat with the teacher as MOD, like the roster sync creates it. */
async function sectionChat(members: Who[], mod: Who) {
  const c = await prisma.conversation.create({ data: { type: 'SECTION', unitId: org.secA.id, title: 'B.Tech 2023 · Section A', shortTitle: 'B.Tech 2023 · Sec A' } });
  await prisma.conversationMember.createMany({ data: [...members.map((m) => ({ conversationId: c.id, userId: m.id })), { conversationId: c.id, userId: mod.id, role: 'MOD' as const }] });
  return c.id;
}

const send = (w: Who, convId: string, body: string, extra: Record<string, unknown> = {}) =>
  http().post(`/api/v1/conversations/${convId}/messages`).set(auth(w)).send({ clientMsgId: randomUUID(), body, ...extra });

beforeAll(async () => {
  app = await createApp();
  await app.listen(0);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
const settle = () => app.get(MessagesService).drain();
beforeEach(async () => {
  if (app) await settle();
  await resetDb(prisma);
  org = await seedOrg(prisma);
});

describe('conversations', () => {
  it('one direct chat per pair, whoever starts it, even when both start at once', async () => {
    const [a, b] = [await person(1), await person(2)];
    const [r1, r2] = await Promise.all([
      http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: b.id }),
      http().post('/api/v1/conversations').set(auth(b)).send({ type: 'DIRECT', userId: a.id }),
    ]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.id).toBe(r2.body.id);
    expect(await prisma.conversation.count({ where: { type: 'DIRECT' } })).toBe(1);
    expect((await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: a.id })).status).toBe(400);
  });

  it('groups: creator is owner, a system line opens it, outsiders get 404 everywhere', async () => {
    const [a, b, c] = [await person(1), await person(2), await person(3)];
    const g = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'GROUP', title: 'PBL Group · NextWave', memberIds: [b.id] }).expect(201);
    const hist = await http().get(`/api/v1/conversations/${g.body.id}/messages`).set(auth(b)).expect(200);
    expect(hist.body.items).toEqual([expect.objectContaining({ type: 'SYSTEM', body: 'Student 1 created the group', seq: 1, sender: null })]);
    const detail = await http().get(`/api/v1/conversations/${g.body.id}`).set(auth(a)).expect(200);
    expect(detail.body).toMatchObject({ type: 'GROUP', myRole: 'OWNER', canModerate: true, memberCount: 2, title: 'PBL Group · NextWave', initials: 'PN' });
    for (const r of [
      http().get(`/api/v1/conversations/${g.body.id}`).set(auth(c)),
      http().get(`/api/v1/conversations/${g.body.id}/messages`).set(auth(c)),
      send(c, g.body.id, 'let me in'),
      http().post(`/api/v1/conversations/${g.body.id}/members`).set(auth(c)).send({ userIds: [c.id] }),
    ])
      expect((await r).status).toBe(404);
  });

  it('only active members of my university can be added', async () => {
    const a = await person(1);
    const pending = await createUser(prisma, org.org.id, { email: 'pending.230111299@gehu.ac.in', status: 'PENDING' });
    const other = await prisma.organization.create({ data: { name: 'Elsewhere', emailDomain: 'else.edu' } });
    const foreign = await createUser(prisma, other.id, { email: 'x@else.edu' });
    for (const id of [pending.id, foreign.id]) expect((await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: id })).status).toBe(400);
    const found = await http().get('/api/v1/users/search?q=230111').set(auth(a)).expect(200);
    expect(found.body.map((p: { id: string }) => p.id)).not.toContain(pending.id);
    expect(found.body.map((p: { id: string }) => p.id)).not.toContain(foreign.id);
  });
});

describe('sending', () => {
  it('a retried send (same clientMsgId) returns the stored message, never a duplicate', async () => {
    const [a, b] = [await person(1), await person(2)];
    const { body: dm } = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: b.id });
    const clientMsgId = randomUUID();
    const tries = await Promise.all(Array.from({ length: 5 }, () => send(a, dm.id, 'hello', { clientMsgId })));
    expect(tries.every((t) => t.status === 201)).toBe(true);
    expect(new Set(tries.map((t) => t.body.id)).size).toBe(1);
    expect(tries.filter((t) => !t.body.duplicate)).toHaveLength(1);
    expect(await prisma.message.count({ where: { conversationId: dm.id } })).toBe(1);
    // Reusing the id in another chat is a conflict, not a silent cross-post.
    const c = await person(3);
    const { body: dm2 } = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: c.id });
    expect((await send(a, dm2.id, 'hello', { clientMsgId })).status).toBe(409);
  });

  it('concurrent senders get gap-free, unique sequence numbers', async () => {
    const people = [await person(1), await person(2), await person(3)];
    const teacher = await person(9, { role: 'FACULTY', name: 'Dr. Meera Joshi' });
    const conv = await sectionChat(people, teacher);
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => send(people[i % 3]!, conv, `m${i}`)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const seqs = results.map((r) => r.body.seq).sort((x, y) => x - y);
    expect(seqs).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect(Number((await prisma.conversation.findUniqueOrThrow({ where: { id: conv } })).lastSeq)).toBe(30);
  });

  it('read-only channels: members cannot post, owners can; replies must stay in the chat', async () => {
    const s = await person(1);
    const head = await person(8, { role: 'HEAD', name: 'HOD CSE' });
    const c = await prisma.conversation.create({ data: { type: 'BROADCAST', title: 'B.Tech CSE · All years', readOnly: true } });
    await prisma.conversationMember.createMany({ data: [{ conversationId: c.id, userId: s.id }, { conversationId: c.id, userId: head.id, role: 'OWNER' }] });
    const denied = await send(s, c.id, 'hi all');
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('READ_ONLY');
    const ok = await send(head, c.id, 'Holiday on Friday').expect(201);
    const list = (await http().get('/api/v1/conversations?type=sections').set(auth(s))).body;
    expect(list[0]).toMatchObject({ readOnly: true, canPost: false, unread: 1, last: { preview: 'Holiday on Friday', mine: false } });

    const other = await person(2);
    const { body: dm } = await http().post('/api/v1/conversations').set(auth(head)).send({ type: 'DIRECT', userId: other.id });
    expect((await send(head, dm.id, 'see above', { replyToId: ok.body.id })).status).toBe(400);
  });

  it('validates input at the boundary', async () => {
    const [a, b] = [await person(1), await person(2)];
    const { body: dm } = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: b.id });
    expect((await send(a, dm.id, '   ')).status).toBe(400);
    expect((await send(a, dm.id, 'x'.repeat(4001))).status).toBe(400);
    expect((await http().post(`/api/v1/conversations/${dm.id}/messages`).set(auth(a)).send({ clientMsgId: 'not-a-uuid', body: 'x' })).status).toBe(400);
  });
});

describe('receipts, unread, sync, notifications', () => {
  it('cursors only move forward and never past the last message; unread follows them', async () => {
    const [a, b] = [await person(1), await person(2)];
    const { body: dm } = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: b.id });
    for (const t of ['one', 'two', 'three']) await send(a, dm.id, t).expect(201);
    expect((await http().get('/api/v1/conversations').set(auth(b))).body[0]).toMatchObject({ unread: 3, last: { preview: 'three' } });
    await http().post(`/api/v1/conversations/${dm.id}/read`).set(auth(b)).send({ seq: 999 }).expect(200);
    const m = await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: dm.id, userId: b.id } } });
    expect(Number(m.lastReadSeq)).toBe(3);
    await http().post(`/api/v1/conversations/${dm.id}/read`).set(auth(b)).send({ seq: 1 }).expect(200);
    expect(Number((await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: dm.id, userId: b.id } } })).lastReadSeq)).toBe(3);
    expect((await http().get('/api/v1/conversations').set(auth(a))).body[0]).toMatchObject({ unread: 0, peer: { id: b.id, readMyLast: true } });
    const info = await http().get(`/api/v1/messages/${(await prisma.message.findFirstOrThrow({ where: { conversationId: dm.id, seq: 3 } })).id}/info`).set(auth(a)).expect(200);
    expect(info.body).toEqual({ readBy: [{ id: b.id, name: 'Student 2' }], deliveredTo: [], pending: 0 });
    // Only the sender (or a moderator) sees message info.
    const third = await prisma.message.findFirstOrThrow({ where: { conversationId: dm.id, seq: 3 } });
    expect((await http().get(`/api/v1/messages/${third.id}/info`).set(auth(b))).status).toBe(404);
  });

  it('unread chat alerts collapse into one inbox row per conversation; reading clears it', async () => {
    const [a, b] = [await person(1), await person(2)];
    const teacher = await person(9, { role: 'FACULTY', name: 'Dr. Meera Joshi' });
    const conv = await sectionChat([a, b], teacher);
    for (const t of ['Is the lab moved?', 'to 12?', 'Is the lab moved to 12?']) await send(a, conv, t).expect(201);
    await settle(); // notification fan-out runs after the response
    const rows = await prisma.notification.findMany({ where: { userId: b.id, category: 'CHAT', readAt: null } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: '3 new messages in B.Tech 2023 · Sec A', body: 'Student: Is the lab moved to 12?', link: `/chat/${conv}` });
    expect(await prisma.notification.count({ where: { userId: a.id, category: 'CHAT' } })).toBe(0); // never notify the sender
    await http().post(`/api/v1/conversations/${conv}/read`).set(auth(b)).send({ seq: 3 }).expect(200);
    expect(await prisma.notification.count({ where: { userId: b.id, category: 'CHAT', readAt: null } })).toBe(0);
  });

  it('muting a chat silences its alerts for me only', async () => {
    const [a, b] = [await person(1), await person(2)];
    const { body: dm } = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: b.id });
    await http().post(`/api/v1/conversations/${dm.id}/mute`).set(auth(b)).send({ duration: '8h' }).expect(200);
    await send(a, dm.id, 'ping').expect(201);
    await settle();
    expect(await prisma.notification.count({ where: { userId: b.id, category: 'CHAT' } })).toBe(0);
  });

  it('sync returns exactly what was missed after each cursor, in order', async () => {
    const [a, b] = [await person(1), await person(2)];
    const { body: dm } = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: b.id });
    for (let i = 1; i <= 5; i++) await send(a, dm.id, `m${i}`).expect(201);
    const page = await http().get(`/api/v1/conversations/${dm.id}/messages?afterSeq=2`).set(auth(b)).expect(200);
    expect(page.body.items.map((m: { body: string }) => m.body)).toEqual(['m3', 'm4', 'm5']);
    const older = await http().get(`/api/v1/conversations/${dm.id}/messages?beforeSeq=3&limit=1`).set(auth(b)).expect(200);
    expect(older.body).toMatchObject({ items: [expect.objectContaining({ body: 'm2' })], hasMore: true });
  });
});

describe('hide, block, report, moderation', () => {
  it('delete-for-me and hiding a person only affect my view', async () => {
    const [a, b, c] = [await person(1), await person(2), await person(3)];
    const teacher = await person(9, { role: 'FACULTY', name: 'Dr. Meera Joshi' });
    const conv = await sectionChat([a, b, c], teacher);
    const m1 = await send(a, conv, 'from a').expect(201);
    await send(b, conv, 'from b').expect(201);
    await http().delete(`/api/v1/messages/${m1.body.id}`).set(auth(c)).expect(200);
    await http().post(`/api/v1/users/${b.id}/block`).set(auth(c)).expect(201);
    expect((await http().get(`/api/v1/conversations/${conv}/messages`).set(auth(c))).body.items).toHaveLength(0);
    expect((await http().get(`/api/v1/conversations/${conv}/messages`).set(auth(a))).body.items).toHaveLength(2);
  });

  it('teacher mutes a member: posting is refused with the end time, a system line is posted, unmute restores it', async () => {
    const [a, b] = [await person(1), await person(2)];
    const teacher = await person(9, { role: 'FACULTY', name: 'Dr. Meera Joshi' });
    const conv = await sectionChat([a, b], teacher);
    expect((await http().post(`/api/v1/conversations/${conv}/moderation/mute`).set(auth(b)).send({ userId: a.id, duration: '1h', reason: 'spam' })).status).toBe(404);
    expect((await http().post(`/api/v1/conversations/${conv}/moderation/mute`).set(auth(teacher)).send({ userId: teacher.id, duration: '1h', reason: 'x1' })).status).toBe(403);
    await http().post(`/api/v1/conversations/${conv}/moderation/mute`).set(auth(teacher)).send({ userId: a.id, duration: '1h', reason: 'spam in group' }).expect(200);
    const refused = await send(a, conv, 'buy answers');
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('MUTED');
    expect(refused.body.error.details.until).toBeDefined();
    const sys = (await http().get(`/api/v1/conversations/${conv}/messages`).set(auth(b))).body.items.at(-1);
    expect(sys).toMatchObject({ type: 'SYSTEM', body: 'Dr. Meera Joshi muted Student 1 for 1 hour · spam in group' });
    expect(await prisma.auditLog.count({ where: { action: 'chat.mute', entityId: a.id } })).toBe(1);
    await http().post(`/api/v1/conversations/${conv}/moderation/unmute`).set(auth(teacher)).send({ userId: a.id }).expect(200);
    await send(a, conv, 'sorry').expect(201);
  });

  it('kick works in groups only; section chats follow the roster', async () => {
    const [a, b] = [await person(1), await person(2)];
    const teacher = await person(9, { role: 'FACULTY', name: 'Dr. Meera Joshi' });
    const conv = await sectionChat([a, b], teacher);
    expect((await http().post(`/api/v1/conversations/${conv}/moderation/remove`).set(auth(teacher)).send({ userId: a.id })).status).toBe(409);
    const g = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'GROUP', title: 'Coding Club', memberIds: [b.id] }).expect(201);
    await http().post(`/api/v1/conversations/${g.body.id}/moderation/remove`).set(auth(a)).send({ userId: b.id }).expect(200);
    expect((await http().get(`/api/v1/conversations/${g.body.id}/messages`).set(auth(b))).status).toBe(404);
  });

  it('report → anonymous queue for the right moderators → one action resolves every report, once', async () => {
    const [a, b, c] = [await person(1, { name: 'Neha Bhatt' }), await person(2, { name: 'Rahul Negi' }), await person(3)];
    const teacher = await person(9, { role: 'FACULTY', name: 'Dr. Meera Joshi' });
    const otherTeacher = await person(10, { role: 'FACULTY', name: 'Prof. Arjun Rawat' });
    const admin = await person(11, { role: 'ADMIN', name: 'Admin Office' });
    const conv = await sectionChat([a, b, c], teacher);
    await send(a, conv, 'Is the lab moved to 12?').expect(201);
    const bad = await send(b, conv, 'Selling last year answer sheets, DM me.').expect(201);
    await send(c, conv, 'please stop posting this here').expect(201);

    expect((await http().post(`/api/v1/messages/${bad.body.id}/report`).set(auth(b)).send({ reason: 'SPAM' })).status).toBe(400); // own message
    await http().post(`/api/v1/messages/${bad.body.id}/report`).set(auth(a)).send({ reason: 'SPAM', hideSender: true }).expect(201);
    await http().post(`/api/v1/messages/${bad.body.id}/report`).set(auth(c)).send({ reason: 'CHEATING' }).expect(201);
    const again = await http().post(`/api/v1/messages/${bad.body.id}/report`).set(auth(c)).send({ reason: 'SPAM' }).expect(201);
    expect(again.body.duplicate).toBe(true);
    expect(await prisma.userBlock.count({ where: { userId: a.id, blockedUserId: b.id } })).toBe(1);

    const q = (await http().get('/api/v1/moderation/reports').set(auth(teacher)).expect(200)).body;
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ count: 2, body: 'Selling last year answer sheets, DM me.', before: 'Neha: Is the lab moved to 12?', after: 'Student: please stop posting this here', sender: { name: 'Rahul Negi' }, canKick: false });
    expect(JSON.stringify(q[0])).not.toContain(a.id); // reporters never exposed
    expect(JSON.stringify(q[0])).not.toContain(c.id);
    expect((await http().get('/api/v1/moderation/reports').set(auth(otherTeacher))).body).toHaveLength(0);
    expect((await http().get('/api/v1/moderation/reports').set(auth(admin))).body).toHaveLength(1);
    expect((await http().get('/api/v1/me/badges').set(auth(admin))).body.openReports).toBe(1);
    expect((await http().get('/api/v1/moderation/reports').set(auth(a))).status).toBe(403);
    expect((await http().post(`/api/v1/moderation/messages/${bad.body.id}/actions`).set(auth(otherTeacher)).send({ action: 'remove' })).status).toBe(404);

    const [x, y] = await Promise.all([
      http().post(`/api/v1/moderation/messages/${bad.body.id}/actions`).set(auth(admin)).send({ action: 'remove' }),
      http().post(`/api/v1/moderation/messages/${bad.body.id}/actions`).set(auth(teacher)).send({ action: 'remove' }),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    expect(await prisma.messageReport.count({ where: { messageId: bad.body.id, status: 'REMOVED' } })).toBe(2);
    const tomb = (await http().get(`/api/v1/conversations/${conv}/messages`).set(auth(c))).body.items.find((m: { id: string }) => m.id === bad.body.id);
    expect(tomb).toMatchObject({ removed: true, body: null });
    expect((await http().get('/api/v1/moderation/stats').set(auth(admin))).body).toMatchObject({ openReports: 0, removed30d: 1 });
    expect((await http().get('/api/v1/moderation/handled').set(auth(admin))).body[0]).toMatchObject({ action: 'moderation.remove', summary: 'removed · Rahul Negi · B.Tech 2023 · Sec A' });
  });

  it('a refused follow-up (muting a teacher) reopens the reports', async () => {
    const a = await person(1);
    const teacher = await person(9, { role: 'FACULTY', name: 'Dr. Meera Joshi' });
    const admin = await person(11, { role: 'ADMIN', name: 'Admin Office' });
    const conv = await sectionChat([a], teacher);
    const m = await send(teacher, conv, 'Quiz on Monday').expect(201);
    await http().post(`/api/v1/messages/${m.body.id}/report`).set(auth(a)).send({ reason: 'OTHER' }).expect(201);
    expect((await http().post(`/api/v1/moderation/messages/${m.body.id}/actions`).set(auth(admin)).send({ action: 'mute', duration: '1h' })).status).toBe(403);
    expect(await prisma.messageReport.count({ where: { messageId: m.body.id, status: 'OPEN' } })).toBe(1);
  });
});

describe('chat files', () => {
  it('a chat upload becomes a FILE message readable by members only', async () => {
    const [a, b, outsider] = [await person(1), await person(2), await person(3)];
    const { body: dm } = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: b.id });
    const pdf = Buffer.from('%PDF-1.7\n%%EOF\n');
    const up = await http().post('/api/v1/media/upload-url').set(auth(a)).send({ fileName: 'DBMS-unit3-notes.pdf', mimeType: 'application/pdf', size: pdf.length, purpose: 'CHAT' }).expect(201);
    expect((await fetch(up.body.uploadUrl, { method: 'PUT', headers: up.body.headers, body: pdf })).ok).toBe(true);
    await http().post(`/api/v1/media/${up.body.mediaId}/complete`).set(auth(a)).expect(200);
    const sent = await send(a, dm.id, 'Unit 3 notes', { mediaId: up.body.mediaId }).expect(201);
    const msg = (await http().get(`/api/v1/conversations/${dm.id}/messages`).set(auth(b))).body.items[0];
    expect(msg).toMatchObject({ id: sent.body.id, type: 'FILE', media: { fileName: 'DBMS-unit3-notes.pdf', kind: 'pdf' } });
    await http().get(`/api/v1/media/${up.body.mediaId}/url`).set(auth(b)).expect(200);
    expect((await http().get(`/api/v1/media/${up.body.mediaId}/url`).set(auth(outsider))).status).toBe(404);
    // Someone else's upload cannot be attached.
    expect((await send(b, dm.id, 'mine now', { mediaId: up.body.mediaId })).body.error.code).toBe('MEDIA_NOT_READY');
  });
});

describe('realtime', () => {
  function connect(token: string): Promise<Socket> {
    const { port } = app.getHttpServer().address() as AddressInfo;
    return new Promise((resolve, reject) => {
      const s = io(`http://127.0.0.1:${port}`, { path: '/socket.io', transports: ['websocket'], auth: { token }, forceNew: true });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });
  }
  const next = <T>(s: Socket, ev: string) => new Promise<T>((resolve) => s.once(ev, resolve));
  /** Close and let the server finish its disconnect work before the next test truncates tables. */
  const closeAll = async (...sockets: Socket[]) => {
    for (const s of sockets) s.close();
    await new Promise((r) => setTimeout(r, 250));
  };

  it('chat:send acks the sender, fans out chat:new, receipts and typing to the other member', async () => {
    const [a, b] = [await person(1), await person(2)];
    const { body: dm } = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'DIRECT', userId: b.id });
    const [sa, sb] = [await connect(a.token), await connect(b.token)];
    try {
      const incoming = next<{ body: string; seq: number }>(sb, 'chat:new');
      const clientMsgId = randomUUID();
      const ack = await sa.timeout(5000).emitWithAck('chat:send', { clientMsgId, conversationId: dm.id, body: 'Thank you ma’am' });
      expect(ack).toMatchObject({ ok: true, data: { clientMsgId, seq: 1, duplicate: false } });
      expect(await incoming).toMatchObject({ body: 'Thank you ma’am', seq: 1 });

      const receipt = next<{ userId: string; lastReadSeq: number }>(sa, 'chat:receipt');
      await sb.timeout(5000).emitWithAck('chat:read', { conversationId: dm.id, seq: 1 });
      expect(await receipt).toMatchObject({ userId: b.id, lastReadSeq: 1 });

      const typing = next<{ userId: string; typing: boolean }>(sa, 'chat:typing');
      await sb.timeout(5000).emitWithAck('chat:typing', { conversationId: dm.id, typing: true });
      expect(await typing).toMatchObject({ userId: b.id, name: 'Student 2', typing: true });

      const bad = await sa.timeout(5000).emitWithAck('chat:send', { clientMsgId: 'nope', conversationId: dm.id, body: 'x' });
      expect(bad).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    } finally {
      await closeAll(sa, sb);
    }
  });

  it('a removed member stops receiving the group after being kicked', async () => {
    const [a, b] = [await person(1), await person(2)];
    const g = await http().post('/api/v1/conversations').set(auth(a)).send({ type: 'GROUP', title: 'Coding Club', memberIds: [b.id] }).expect(201);
    const sb = await connect(b.token);
    try {
      await http().post(`/api/v1/conversations/${g.body.id}/moderation/remove`).set(auth(a)).send({ userId: b.id }).expect(200);
      let got = false;
      sb.on('chat:new', (m: { body: string }) => {
        if (m.body === 'after kick') got = true;
      });
      await send(a, g.body.id, 'after kick').expect(201);
      await new Promise((r) => setTimeout(r, 300));
      expect(got).toBe(false);
    } finally {
      await closeAll(sb);
    }
  });
});
