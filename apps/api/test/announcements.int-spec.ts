import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp, createUser, login, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let org: Awaited<ReturnType<typeof seedOrg>>;
let teacher: { id: string; token: string };
const http = () => request(app.getHttpServer());
const auth = (t: { token: string }) => ({ Authorization: `Bearer ${t.token}` });
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

async function student(n: number, sectionId = org.secA.id, name = `Student ${n}`) {
  const u = await createUser(prisma, org.org.id, { email: `student${n}.23011100${n}@gehu.ac.in`, name, sectionId, enrollmentId: `23011100${n}` });
  return { id: u.id, token: (await login(app, u.email)).token };
}

function post(as: { token: string }, body: Record<string, unknown>) {
  return http()
    .post('/api/v1/announcements')
    .set(auth(as))
    .send({ title: 'Quiz 2 on Monday', body: 'SQL joins. 20 marks.', targetUnitIds: [org.secA.id], ...body });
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

describe('poster scope', () => {
  it('faculty may post only to taught sections; the server rejects the rest with TARGET_NOT_ALLOWED', async () => {
    const scope = await http().get('/api/v1/announcements/scope').set(auth(teacher)).expect(200);
    const node = (id: string) => scope.body.nodes.find((n: { id: string }) => n.id === id);
    expect(node(org.secA.id)).toMatchObject({ canPost: true });
    expect(node(org.secB.id)).toMatchObject({ canPost: false, note: 'not your section' });
    expect(node(org.year.id)).toMatchObject({ canPost: false, selectAll: true });
    expect(scope.body.canSetSender).toBe(false);

    for (const target of [org.secB.id, org.year.id, org.course.id, org.root.id]) {
      const r = await post(teacher, { targetUnitIds: [org.secA.id, target] });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('TARGET_NOT_ALLOWED');
      expect(r.body.error.details.unitIds).toEqual([target]);
    }
    expect(await prisma.announcement.count()).toBe(0);
  });

  it('students cannot post; faculty cannot use an office name', async () => {
    const s = await student(1);
    expect((await post(s, {})).status).toBe(403);
    expect((await post(teacher, { senderLabel: 'HOD Office' })).status).toBe(403);
  });

  it('validates input at the boundary', async () => {
    expect((await post(teacher, { title: 'x' })).status).toBe(400);
    expect((await post(teacher, { targetUnitIds: [] })).status).toBe(400);
    expect((await post(teacher, { expiresAt: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
    expect((await post(teacher, { dueAt: inDays(5), expiresAt: inDays(2) })).status).toBe(400);
  });
});

describe('recipients and visibility', () => {
  it('a section notice reaches only that section’s active students (snapshot), not the author or pending accounts', async () => {
    const a1 = await student(1);
    await student(2);
    await student(3, org.secB.id);
    await createUser(prisma, org.org.id, { email: 'pending.230111009@gehu.ac.in', sectionId: org.secA.id, status: 'PENDING' });

    const reach = await http().post('/api/v1/announcements/reach').set(auth(teacher)).send({ targetUnitIds: [org.secA.id] }).expect(200);
    expect(reach.body).toEqual({ recipients: 2, students: 2 });
    const r = await post(teacher, {}).expect(201);
    expect(r.body.recipientCount).toBe(2);

    const feed = await http().get('/api/v1/announcements/feed').set(auth(a1)).expect(200);
    expect(feed.body.items).toHaveLength(1);
    expect(feed.body.items[0]).toMatchObject({ title: 'Quiz 2 on Monday', sender: 'Dr. Meera Joshi', audience: ['A'], canManage: false, me: { seenAt: null, ackAt: null } });
    const other = await student(4, org.secB.id);
    expect((await http().get('/api/v1/announcements/feed').set(auth(other))).body.items).toHaveLength(0);
    expect((await http().get(`/api/v1/announcements/${r.body.id}`).set(auth(other))).status).toBe(404);
  });

  it('a course notice from the head reaches every section below it, plus staff; other courses never see it', async () => {
    const head = await createUser(prisma, org.org.id, { email: 'head.cse@gehu.ac.in', name: 'HOD CSE', role: 'HEAD' });
    await prisma.unitMember.create({ data: { unitId: org.course.id, userId: head.id, memberRole: 'HEAD' } });
    const h = { token: (await login(app, head.email)).token };
    const bca = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'COURSE', name: 'BCA', shortName: 'BCA', path: 'gehu/bca', parentId: org.root.id } });
    const bcaSec = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'SECTION', name: 'A', shortName: 'A', path: 'gehu/bca/a', parentId: bca.id } });
    const sA = await student(1);
    const sB = await student(2, org.secB.id);
    const sBca = await student(3, bcaSec.id);

    const r = await post(h, { targetUnitIds: [org.course.id], senderLabel: 'HOD Office', priority: 'IMPORTANT' }).expect(201);
    expect(r.body.recipientCount).toBe(3); // two students + the teacher of section A (staff below the course)
    for (const s of [sA, sB]) expect((await http().get('/api/v1/announcements/feed').set(auth(s))).body.items[0]).toMatchObject({ sender: 'HOD Office', priority: 'IMPORTANT' });
    expect((await http().get('/api/v1/announcements/feed').set(auth(sBca))).body.items).toHaveLength(0);
    expect((await http().post(`/api/v1/announcements/${r.body.id}/read`).set(auth(sBca)).expect(200)).body.marked).toBe(0);
  });

  it('nested courses: every branch HOD can post to the parent programme (all branches), never to another branch', async () => {
    // GEHU → B.Tech → { B.Tech CSE (seed course: 2023 → A, B), B.Tech ECE → 2023 → A }
    const bt = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'COURSE', name: 'B.Tech', shortName: 'B.Tech', path: 'gehu/b-tech', parentId: org.root.id } });
    await prisma.orgUnit.update({ where: { id: org.course.id }, data: { parentId: bt.id } });
    const ece = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'COURSE', name: 'B.Tech ECE', shortName: 'ECE', path: 'gehu/b-tech/ece', parentId: bt.id } });
    const eceYear = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'YEAR', name: '2023', shortName: '2023', path: 'gehu/b-tech/ece/2023', parentId: ece.id } });
    const eceA = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'SECTION', name: 'Section A', shortName: 'A', path: 'gehu/b-tech/ece/2023/a', parentId: eceYear.id } });
    const headOf = async (email: string, unitId: string) => {
      const u = await createUser(prisma, org.org.id, { email, role: 'HEAD' });
      await prisma.unitMember.create({ data: { unitId, userId: u.id, memberRole: 'HEAD' } });
      return { token: (await login(app, u.email)).token };
    };
    const cseHead = await headOf('head.cse@gehu.ac.in', org.course.id);
    const eceHead = await headOf('head.ece@gehu.ac.in', ece.id);
    const sCse = await student(1);
    const sEce = await student(2, eceA.id);

    const scope = await http().get('/api/v1/announcements/scope').set(auth(cseHead)).expect(200);
    const node = (id: string) => scope.body.nodes.find((n: { id: string }) => n.id === id);
    expect(node(bt.id)).toMatchObject({ canPost: true, note: 'course · all branches · 2 students' });
    expect(node(org.course.id)).toMatchObject({ canPost: true });
    expect(node(ece.id)).toBeUndefined(); // another branch is not even listed

    // Both branch HODs reach both branches through B.Tech.
    for (const h of [cseHead, eceHead]) {
      const r = await post(h, { targetUnitIds: [bt.id] }).expect(201);
      for (const s of [sCse, sEce]) expect((await http().get('/api/v1/announcements/feed').set(auth(s))).body.items.map((i: { id: string }) => i.id)).toContain(r.body.id);
    }
    // …but not into each other's branch, and never the whole university.
    for (const [h, other] of [[cseHead, ece.id], [eceHead, org.course.id]] as const) {
      const r = await post(h, { targetUnitIds: [other] });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('TARGET_NOT_ALLOWED');
    }
    expect((await post(cseHead, { targetUnitIds: [org.root.id] })).status).toBe(403);
  });

  it('a university notice from an admin reaches every active account', async () => {
    const admin = await createUser(prisma, org.org.id, { email: 'admin@gehu.ac.in', role: 'ADMIN' });
    const ad = { token: (await login(app, admin.email)).token };
    await student(1);
    await student(2, org.secB.id);
    const r = await post(ad, { targetUnitIds: [org.root.id], senderLabel: 'Admin Office' }).expect(201);
    expect(r.body.recipientCount).toBe(3); // 2 students + the teacher
  });
});

describe('read, acknowledge, badges', () => {
  it('ack is idempotent, implies seen, clears the badge and the "to acknowledge" filter', async () => {
    const s = await student(1);
    const r = await post(teacher, { requiresAck: true }).expect(201);
    const badges0 = await http().get('/api/v1/me/badges').set(auth(s)).expect(200);
    expect(badges0.body.announcementsToAct).toBe(1);
    expect((await http().get('/api/v1/announcements/feed?filter=ack').set(auth(s))).body.items).toHaveLength(1);

    // Seeing alone does not clear a must-acknowledge notice.
    await http().post('/api/v1/announcements/read').set(auth(s)).send({ ids: [r.body.id] }).expect(200);
    expect((await http().get('/api/v1/me/badges').set(auth(s))).body.announcementsToAct).toBe(1);

    const first = await http().post(`/api/v1/announcements/${r.body.id}/ack`).set(auth(s)).expect(200);
    const again = await http().post(`/api/v1/announcements/${r.body.id}/ack`).set(auth(s)).expect(200);
    expect(again.body.ackAt).toBe(first.body.ackAt);
    expect((await http().get('/api/v1/me/badges').set(auth(s))).body.announcementsToAct).toBe(0);
    expect((await http().get('/api/v1/announcements/feed?filter=ack').set(auth(s))).body.items).toHaveLength(0);
    const item = (await http().get(`/api/v1/announcements/${r.body.id}`).set(auth(s))).body;
    expect(item.me.ackAt).toBe(first.body.ackAt);
    expect(item.me.seenAt).not.toBeNull();
  });

  it('ack is refused when not required, and hidden from people outside the audience', async () => {
    const s = await student(1);
    const outsider = await student(2, org.secB.id);
    const plain = await post(teacher, {}).expect(201);
    expect((await http().post(`/api/v1/announcements/${plain.body.id}/ack`).set(auth(s))).body.error.code).toBe('ACK_NOT_REQUIRED');
    const must = await post(teacher, { requiresAck: true }).expect(201);
    expect((await http().post(`/api/v1/announcements/${must.body.id}/ack`).set(auth(outsider))).status).toBe(404);
  });

  it('filters: important, expired, search', async () => {
    const s = await student(1);
    await post(teacher, { title: 'Library hours extended', priority: 'IMPORTANT' }).expect(201);
    const old = await post(teacher, { title: 'Lab moved to Lab 2' }).expect(201);
    await prisma.announcement.update({ where: { id: old.body.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const f = (q: string) => http().get(`/api/v1/announcements/feed?${q}`).set(auth(s)).then((r) => r.body.items.map((i: { title: string }) => i.title));
    expect(await f('filter=all')).toEqual(['Library hours extended']);
    expect(await f('filter=important')).toEqual(['Library hours extended']);
    expect(await f('filter=expired')).toEqual(['Lab moved to Lab 2']);
    expect(await f('filter=all&q=LIBRARY')).toEqual(['Library hours extended']);
    expect(await f('filter=all&q=nothing')).toEqual([]);
  });

  it('summary: audience path, needs-action and by-sender', async () => {
    const s = await student(1);
    await post(teacher, { requiresAck: true, title: 'Mid-sem exams notice' }).expect(201);
    await post(teacher, { title: 'DBMS assignment 3', dueAt: inDays(2) }).expect(201);
    const sum = (await http().get('/api/v1/announcements/summary').set(auth(s)).expect(200)).body;
    expect(sum.audiencePath).toEqual(['GEHU', 'B.Tech CSE', '2023', 'A']);
    expect(sum.needsAction.map((x: { title: string; kind: string }) => `${x.title}:${x.kind}`).sort()).toEqual(['DBMS assignment 3:due', 'Mid-sem exams notice:ack']);
    expect(sum.bySender).toEqual([{ sender: 'Section teachers', count: 2 }]);
  });
});

describe('stats, CSV, reminders (poster only)', () => {
  it('counts only the recipient snapshot; late joiners can read but never move the numbers', async () => {
    const s1 = await student(1, org.secA.id, 'Riya Chauhan');
    await student(2, org.secA.id, '=HYPERLINK("x")');
    const r = await post(teacher, { requiresAck: true }).expect(201);
    await http().post(`/api/v1/announcements/${r.body.id}/ack`).set(auth(s1)).expect(200);
    const late = await student(3);
    expect((await http().get('/api/v1/announcements/feed').set(auth(late))).body.items).toHaveLength(1);
    await http().post(`/api/v1/announcements/${r.body.id}/ack`).set(auth(late)).expect(200);

    const st = (await http().get(`/api/v1/announcements/${r.body.id}/stats`).set(auth(teacher)).expect(200)).body;
    expect(st).toMatchObject({ delivered: 2, seen: 1, acked: 1, notAcked: 1, notOpened: 1, pendingTotal: 1 });
    expect(st.bySection).toEqual([{ label: '2023 · A', total: 2, seen: 1, acked: 1 }]);
    expect(st.pending).toEqual([expect.objectContaining({ name: '=HYPERLINK("x")', state: 'not_opened', section: '2023 · A' })]);
    expect(st.timeline.at(-1)).toMatchObject({ seen: 1, acked: 1 });
    expect(st.timeline[0]).toMatchObject({ seen: 0, acked: 0 });

    const csv = await http().get(`/api/v1/announcements/${r.body.id}/non-ack.csv`).set(auth(teacher)).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('enrollment_id,name,email,section,seen_at,acked_at');
    expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`); // formula neutralised
    expect(csv.text).not.toContain('Riya');

    const mine = (await http().get('/api/v1/announcements/mine').set(auth(teacher)).expect(200)).body.items;
    expect(mine[0]).toMatchObject({ sentTo: '2023 A', delivered: 2, seen: 1, acked: 1, status: 'live' });
  });

  it('other staff and students cannot see stats, CSV, edit or remind (404, no existence leak)', async () => {
    const s = await student(1);
    const r = await post(teacher, { requiresAck: true }).expect(201);
    const other = await createUser(prisma, org.org.id, { email: 'arjun.rawat@gehu.ac.in', role: 'FACULTY' });
    const o = { token: (await login(app, other.email)).token };
    expect((await http().get(`/api/v1/announcements/${r.body.id}/stats`).set(auth(o))).status).toBe(404);
    expect((await http().get(`/api/v1/announcements/${r.body.id}/non-ack.csv`).set(auth(o))).status).toBe(404);
    expect((await http().post(`/api/v1/announcements/${r.body.id}/remind`).set(auth(o))).status).toBe(404);
    expect((await http().patch(`/api/v1/announcements/${r.body.id}`).set(auth(o)).send({ title: 'Hijacked title' })).status).toBe(404);
    expect((await http().get(`/api/v1/announcements/${r.body.id}/stats`).set(auth(s))).status).toBe(403);
  });

  it('remind sends once; a second (or a parallel) reminder within the cooldown is refused', async () => {
    const s1 = await student(1);
    await student(2);
    const r = await post(teacher, { requiresAck: true }).expect(201);
    await http().post(`/api/v1/announcements/${r.body.id}/ack`).set(auth(s1)).expect(200);
    const before = await prisma.notification.count();

    const [a, b] = await Promise.all([
      http().post(`/api/v1/announcements/${r.body.id}/remind`).set(auth(teacher)),
      http().post(`/api/v1/announcements/${r.body.id}/remind`).set(auth(teacher)),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 429]);
    const ok = a.status === 200 ? a : b;
    const refused = a.status === 200 ? b : a;
    expect(ok.body.reminded).toBe(1);
    expect(refused.body.error.code).toBe('REMIND_COOLDOWN');
    expect(await prisma.notification.count()).toBe(before + 1); // only the student who has not acked
    const st = (await http().get(`/api/v1/announcements/${r.body.id}/stats`).set(auth(teacher))).body;
    expect(st.announcement.remindAvailableAt).not.toBeNull();
  });

  it('remind refuses when everyone acknowledged or the notice expired', async () => {
    const s1 = await student(1);
    const r = await post(teacher, { requiresAck: true }).expect(201);
    await http().post(`/api/v1/announcements/${r.body.id}/ack`).set(auth(s1)).expect(200);
    expect((await http().post(`/api/v1/announcements/${r.body.id}/remind`).set(auth(teacher))).status).toBe(409);
    await student(2);
    const r2 = await post(teacher, { requiresAck: true }).expect(201);
    await prisma.announcement.update({ where: { id: r2.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await http().post(`/api/v1/announcements/${r2.body.id}/remind`).set(auth(teacher))).status).toBe(409);
  });

  it('edit is audited and keeps acknowledgements', async () => {
    const s1 = await student(1);
    const r = await post(teacher, { requiresAck: true }).expect(201);
    await http().post(`/api/v1/announcements/${r.body.id}/ack`).set(auth(s1)).expect(200);
    const e = await http().patch(`/api/v1/announcements/${r.body.id}`).set(auth(teacher)).send({ title: 'Quiz 2 moved to Tuesday' }).expect(200);
    expect(e.body.editedAt).not.toBeNull();
    expect(await prisma.announcementAck.count({ where: { announcementId: r.body.id } })).toBe(1);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'announcement.edit', entityId: r.body.id } });
    expect(audit?.before).toEqual({ title: 'Quiz 2 on Monday' });
    expect(audit?.after).toEqual({ title: 'Quiz 2 moved to Tuesday' });
  });
});

describe('notification inbox', () => {
  it('posting fills recipients’ inboxes; inbox is per user; read and read-all work', async () => {
    const s = await student(1);
    const other = await student(2, org.secB.id);
    await post(teacher, { requiresAck: true, priority: 'IMPORTANT' }).expect(201);
    const inbox = (await http().get('/api/v1/notifications').set(auth(s)).expect(200)).body.items;
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ category: 'ANNOUNCEMENT', kind: 'announcement', title: 'Important notice from Dr. Meera Joshi', badge: { label: 'acknowledge', tone: 'ink' }, readAt: null });
    expect((await http().get('/api/v1/notifications').set(auth(other))).body.items).toHaveLength(0);

    // Someone else's notification id → 404, and it stays unread.
    expect((await http().post(`/api/v1/notifications/${inbox[0].id}/read`).set(auth(other))).status).toBe(404);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: inbox[0].id } })).readAt).toBeNull();

    expect((await http().get('/api/v1/notifications?category=attendance').set(auth(s))).body.items).toHaveLength(0);
    expect((await http().post('/api/v1/notifications/read-all').set(auth(s)).send({ category: 'chat' })).body.updated).toBe(0);
    expect((await http().post('/api/v1/notifications/read-all').set(auth(s)).send({})).body.updated).toBe(1);
    expect((await http().get('/api/v1/me/badges').set(auth(s))).body.notificationsUnread).toBe(0);
  });
});

describe('push subscriptions', () => {
  it('only real push-service endpoints are accepted (SSRF guard)', async () => {
    const s = await student(1);
    const keys = { p256dh: 'p'.repeat(40), auth: 'a'.repeat(16) };
    const sub = (endpoint: string) => http().post('/api/v1/me/push-subscriptions').set(auth(s)).send({ endpoint, keys });
    for (const bad of ['http://169.254.169.254/latest', 'https://localhost:3000/x', 'https://fcm.googleapis.com.evil.io/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x'])
      expect((await sub(bad)).status).toBe(400);
    expect((await sub('https://fcm.googleapis.com/fcm/send/abc123')).status).toBeLessThan(300);
    expect(await prisma.pushSubscription.count({ where: { userId: s.id } })).toBe(1);
  });
});

describe('attachments (media upload flow)', () => {
  const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer<<>>\n%%EOF\n');

  async function upload(as: { token: string }, name: string, bytes: Buffer, mimeType = 'application/pdf') {
    const u = await http().post('/api/v1/media/upload-url').set(auth(as)).send({ fileName: name, mimeType, size: bytes.length, purpose: 'ANNOUNCEMENT' });
    if (u.status !== 201) return { status: u.status, body: u.body };
    const put = await fetch(u.body.uploadUrl, { method: 'PUT', headers: u.body.headers, body: bytes });
    expect(put.ok).toBe(true);
    const c = await http().post(`/api/v1/media/${u.body.mediaId}/complete`).set(auth(as));
    return { status: c.status, body: c.body, mediaId: u.body.mediaId as string };
  }

  it('refuses blocked, unknown, oversized and mismatched files before handing out a URL', async () => {
    const ask = (fileName: string, mimeType: string, size: number) =>
      http().post('/api/v1/media/upload-url').set(auth(teacher)).send({ fileName, mimeType, size, purpose: 'ANNOUNCEMENT' });
    expect((await ask('run.exe', 'application/octet-stream', 10)).body.error.code).toBe('FILE_TYPE_BLOCKED');
    expect((await ask('page.html', 'text/html', 10)).body.error.code).toBe('FILE_TYPE_BLOCKED');
    expect((await ask('notes.pdf', 'image/png', 10)).body.error.code).toBe('FILE_TYPE_BLOCKED');
    expect((await ask('big.pdf', 'application/pdf', 26 * 1024 * 1024)).body.error.code).toBe('FILE_TOO_LARGE');
    const s = await student(1);
    expect((await http().post('/api/v1/media/upload-url').set(auth(s)).send({ fileName: 'a.pdf', mimeType: 'application/pdf', size: 10, purpose: 'ANNOUNCEMENT' })).status).toBe(403);
  });

  it('a renamed file is caught by its magic bytes and blocked', async () => {
    const r = await upload(teacher, 'syllabus.pdf', Buffer.from('<html><script>alert(1)</script></html>'));
    expect(r.status).toBe(422);
    expect((await prisma.media.findUniqueOrThrow({ where: { id: r.mediaId! } })).status).toBe('BLOCKED');
    expect((await post(teacher, { attachmentIds: [r.mediaId] })).body.error.code).toBe('MEDIA_NOT_READY');
  });

  it('a verified PDF can be attached; recipients get a short-lived link, outsiders do not', async () => {
    const s = await student(1);
    const outsider = await student(2, org.secB.id);
    const up = await upload(teacher, 'quiz2-syllabus.pdf', PDF);
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ status: 'READY', kind: 'pdf' });
    const r = await post(teacher, { attachmentIds: [up.mediaId] }).expect(201);
    const item = (await http().get(`/api/v1/announcements/${r.body.id}`).set(auth(s))).body;
    expect(item.attachments).toEqual([expect.objectContaining({ id: up.mediaId, fileName: 'quiz2-syllabus.pdf', kind: 'pdf' })]);
    const link = await http().get(`/api/v1/media/${up.mediaId}/url`).set(auth(s)).expect(200);
    const file = await fetch(link.body.url);
    expect(Buffer.from(await file.arrayBuffer()).equals(PDF)).toBe(true);
    expect((await http().get(`/api/v1/media/${up.mediaId}/url`).set(auth(outsider))).status).toBe(404);
  });

  it('review H3/H4: the served type is the verified one, and a late overwrite of the upload link reaches nobody', async () => {
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('<script>alert(1)</script>')]);
    const u = await http().post('/api/v1/media/upload-url').set(auth(teacher)).send({ fileName: 'pic.png', mimeType: 'image/png', size: PNG.length, purpose: 'ANNOUNCEMENT' }).expect(201);
    // The uploader lies about the type on the PUT (the presigned link cannot stop that).
    expect((await fetch(u.body.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: PNG })).ok).toBe(true);
    const done = await http().post(`/api/v1/media/${u.body.mediaId}/complete`).set(auth(teacher));
    expect(done.status).toBe(422); // stored as text/html, declared image/png
    expect((await prisma.media.findUniqueOrThrow({ where: { id: u.body.mediaId } })).status).toBe('BLOCKED');

    // An honest upload: verified, moved, and served with the verified type whatever happens later.
    const ok = await http().post('/api/v1/media/upload-url').set(auth(teacher)).send({ fileName: 'notes.pdf', mimeType: 'application/pdf', size: PDF.length, purpose: 'ANNOUNCEMENT' }).expect(201);
    await fetch(ok.body.uploadUrl, { method: 'PUT', headers: ok.body.headers, body: PDF });
    await http().post(`/api/v1/media/${ok.body.mediaId}/complete`).set(auth(teacher)).expect(200);
    const row = await prisma.media.findUniqueOrThrow({ where: { id: ok.body.mediaId } });
    expect(row.storageKey.startsWith('media/ready/')).toBe(true);
    // The upload link is still alive for a few minutes: overwrite it with something else.
    await fetch(ok.body.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: Buffer.from('<html>swapped</html>') });
    const link = await http().get(`/api/v1/media/${ok.body.mediaId}/url`).set(auth(teacher)).expect(200);
    const file = await fetch(link.body.url);
    expect(file.headers.get('content-type')).toBe('application/pdf');
    expect(file.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(Buffer.from(await file.arrayBuffer()).equals(PDF)).toBe(true);
  });

  it('cannot attach someone else’s upload', async () => {
    const other = await createUser(prisma, org.org.id, { email: 'arjun.rawat@gehu.ac.in', role: 'FACULTY' });
    const o = { token: (await login(app, other.email)).token };
    const up = await upload(o, 'theirs.pdf', PDF);
    expect((await post(teacher, { attachmentIds: [up.mediaId] })).body.error.code).toBe('MEDIA_NOT_READY');
    expect((await http().post(`/api/v1/media/${up.mediaId}/complete`).set(auth(teacher))).status).toBe(404);
  });
});
