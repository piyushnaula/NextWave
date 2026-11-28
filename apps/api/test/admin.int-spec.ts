import { INestApplication } from '@nestjs/common';
import { DEFAULT_POLICY } from '@nextwave/shared';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { RosterService } from '../src/modules/admin/roster.service';
import { createApp, createUser, login, PASSWORD, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let org: Awaited<ReturnType<typeof seedOrg>>;
let adminToken: string;
let adminId: string;
const http = () => request(app.getHttpServer());
const asAdmin = (r: request.Test) => r.set('Authorization', `Bearer ${adminToken}`);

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
  const admin = await createUser(prisma, org.org.id, { email: 'admin.office@gehu.ac.in', role: 'ADMIN' });
  adminId = admin.id;
  adminToken = (await login(app, admin.email)).token;
});

describe('admin access control', () => {
  it('students and faculty get 403 on every admin route', async () => {
    await createUser(prisma, org.org.id, { email: 'neha.bhatt@gehu.ac.in', sectionId: org.secA.id });
    await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    for (const email of ['neha.bhatt@gehu.ac.in', 'meera.joshi@gehu.ac.in']) {
      const { token } = await login(app, email);
      for (const path of ['/api/v1/admin/units', '/api/v1/admin/users', '/api/v1/admin/audit', '/api/v1/admin/policies']) {
        const r = await http().get(path).set('Authorization', `Bearer ${token}`);
        expect(r.status).toBe(403);
      }
    }
  });
});

describe('org tree', () => {
  it('creating a section also creates its section chat; only valid child types are allowed', async () => {
    const r = await asAdmin(http().post('/api/v1/admin/units')).send({ parentId: org.year.id, name: 'Section C', shortName: 'C' }).expect(201);
    expect(r.body.type).toBe('SECTION');
    expect(r.body.path).toBe('gehu/btech/2023/c');
    expect(await prisma.conversation.count({ where: { unitId: r.body.id, type: 'SECTION' } })).toBe(1);
    const leaf = await asAdmin(http().post('/api/v1/admin/units')).send({ parentId: r.body.id, name: 'Nope' });
    expect(leaf.status).toBe(422);
    const dup = await asAdmin(http().post('/api/v1/admin/units')).send({ parentId: org.year.id, name: 'C' });
    expect(dup.status).toBe(409);
  });

  it('moving a year re-roots descendant paths; a section cannot be moved under a course', async () => {
    const other = await prisma.orgUnit.create({ data: { orgId: org.org.id, parentId: org.root.id, type: 'COURSE', name: 'BCA', shortName: 'BCA', path: 'gehu/bca' } });
    await asAdmin(http().patch(`/api/v1/admin/units/${org.year.id}`)).send({ parentId: other.id }).expect(200);
    const sec = await prisma.orgUnit.findUniqueOrThrow({ where: { id: org.secB.id } });
    expect(sec.path).toBe('gehu/bca/2023/b');
    const bad = await asAdmin(http().patch(`/api/v1/admin/units/${org.secA.id}`)).send({ parentId: other.id });
    expect(bad.status).toBe(422);
  });

  it('moving a section into another year works; a name clash at the target is refused and changes nothing', async () => {
    const bca = await prisma.orgUnit.create({ data: { orgId: org.org.id, parentId: org.root.id, type: 'COURSE', name: 'BCA', shortName: 'BCA', path: 'gehu/bca' } });
    const bca23 = await prisma.orgUnit.create({ data: { orgId: org.org.id, parentId: bca.id, type: 'YEAR', name: '2023', shortName: '2023', path: 'gehu/bca/2023' } });
    await asAdmin(http().patch(`/api/v1/admin/units/${org.secB.id}`)).send({ parentId: bca23.id }).expect(200);
    expect(await prisma.orgUnit.findUniqueOrThrow({ where: { id: org.secB.id } })).toMatchObject({ parentId: bca23.id, path: 'gehu/bca/2023/b' });
    expect(await prisma.auditLog.count({ where: { action: 'org.move', entityId: org.secB.id } })).toBe(1);

    // The year under BCA now has a "B"; moving the other "B"-named section there clashes.
    const clash = await prisma.orgUnit.create({ data: { orgId: org.org.id, parentId: org.year.id, type: 'SECTION', name: 'Section B2', shortName: 'B', path: `${(await prisma.orgUnit.findUniqueOrThrow({ where: { id: org.year.id } })).path}/b` } });
    const res = await asAdmin(http().patch(`/api/v1/admin/units/${clash.id}`)).send({ parentId: bca23.id });
    expect(res.status).toBe(409);
    expect(await prisma.orgUnit.findUniqueOrThrow({ where: { id: clash.id } })).toMatchObject({ parentId: org.year.id });
  });

  it('tree aggregates student counts upwards', async () => {
    await createUser(prisma, org.org.id, { email: 's.one@gehu.ac.in', sectionId: org.secA.id });
    await createUser(prisma, org.org.id, { email: 's.two@gehu.ac.in', sectionId: org.secB.id });
    const r = await asAdmin(http().get('/api/v1/admin/units')).expect(200);
    const by = (id: string) => r.body.find((n: { id: string }) => n.id === id);
    expect(by(org.secA.id).students).toBe(1);
    expect(by(org.year.id).students).toBe(2);
    expect(by(org.root.id).students).toBe(2);
  });

  it('assigning a teacher adds teaching, section membership and chat moderator; duplicates are refused', async () => {
    const conv = await prisma.conversation.create({ data: { type: 'SECTION', unitId: org.secA.id, title: 'A' } });
    const t = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    // A teacher needs the branch and the subject on their profile before any class.
    const refused = await asAdmin(http().post(`/api/v1/admin/units/${org.secA.id}/teachers`)).send({ teacherId: t.id, subjectId: org.subject.id }).expect(422);
    expect(refused.body.error.message).toMatch(/branches/);
    await asAdmin(http().put(`/api/v1/admin/users/${t.id}/teaching`)).send({ courseIds: [org.course.id], subjectIds: [org.subject.id] }).expect(200);
    await asAdmin(http().post(`/api/v1/admin/units/${org.secA.id}/teachers`)).send({ teacherId: t.id, subjectId: org.subject.id }).expect(201);
    expect(await prisma.unitMember.findUnique({ where: { unitId_userId: { unitId: org.secA.id, userId: t.id } } })).toMatchObject({ memberRole: 'TEACHER' });
    expect(await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: conv.id, userId: t.id } } })).toMatchObject({ role: 'MOD' });
    const dup = await asAdmin(http().post(`/api/v1/admin/units/${org.secA.id}/teachers`)).send({ teacherId: t.id, subjectId: org.subject.id });
    expect(dup.status).toBe(409);
    const detail = await asAdmin(http().get(`/api/v1/admin/units/${org.secA.id}`)).expect(200);
    await asAdmin(http().delete(`/api/v1/admin/units/${org.secA.id}/teachers/${detail.body.teaching[0].id}`)).expect(204);
    expect(await prisma.unitMember.count({ where: { unitId: org.secA.id, userId: t.id } })).toBe(0);
  });
});

describe('nested courses (design 08)', () => {
  const post = (body: Record<string, unknown>) => asAdmin(http().post('/api/v1/admin/units')).send(body);
  const move = (id: string, parentId: string) => asAdmin(http().patch(`/api/v1/admin/units/${id}`)).send({ parentId });
  const unit = (id: string) => prisma.orgUnit.findUniqueOrThrow({ where: { id } });
  // Seed: GEHU → B.Tech CSE (path gehu/btech) → 2023 → A, B.
  async function programme() {
    const bt = (await post({ parentId: org.root.id, name: 'B.Tech', shortName: 'B.Tech' }).expect(201)).body as { id: string };
    await move(org.course.id, bt.id).expect(200);
    return bt;
  }

  it('moves a course under a course: paths re-rooted, labels kept, move audited', async () => {
    const bt = await programme();
    expect(await unit(org.course.id)).toMatchObject({ parentId: bt.id, path: 'gehu/b-tech/b-tech-cse' });
    expect((await unit(org.secA.id)).path).toBe('gehu/b-tech/b-tech-cse/2023/a');
    // Section labels keep the nearest course; the nested course drops the repeated "B.Tech".
    expect((await asAdmin(http().get(`/api/v1/admin/units/${org.secA.id}`)).expect(200)).body.label).toBe('B.Tech CSE · 2023 · A');
    expect((await asAdmin(http().get(`/api/v1/admin/units/${org.course.id}`)).expect(200)).body.label).toBe('B.Tech CSE');
    expect(await prisma.auditLog.count({ where: { action: 'org.move', entityId: org.course.id } })).toBe(1);
  });

  it('enforces the rules: no mixing, no cycles, at most three course levels', async () => {
    const bt = await programme();
    // B.Tech holds courses → a new child defaults to a course, a year is refused.
    const ece = (await post({ parentId: bt.id, name: 'B.Tech ECE', shortName: 'ECE' }).expect(201)).body as { id: string };
    expect((await unit(ece.id)).type).toBe('COURSE');
    expect((await post({ parentId: bt.id, name: '2025', type: 'YEAR' }).expect(422)).body.error.message).toBe('B.Tech holds courses, so its years go inside one of them.');
    expect((await move(org.year.id, bt.id).expect(422)).body.error.message).toBe('B.Tech holds courses, so its years go inside one of them.');
    // B.Tech CSE holds years → no course inside it; B.Tech cannot go inside its own child.
    expect((await move(ece.id, org.course.id).expect(422)).body.error.message).toBe('B.Tech CSE holds years, so it cannot also hold courses.');
    expect((await move(bt.id, ece.id).expect(422)).body.error.message).toBe('B.Tech cannot go inside itself.');
    // B.Tech (1) → ECE (2) → VLSI (3) is fine; a fourth level is refused.
    const vlsi = (await post({ parentId: ece.id, name: 'VLSI', type: 'COURSE' }).expect(201)).body as { id: string };
    expect((await post({ parentId: vlsi.id, name: 'Chips', type: 'COURSE' }).expect(422)).body.error.message).toBe('Courses nest at most 3 levels deep.');
    // Nothing moved by the refused requests.
    expect(await unit(org.year.id)).toMatchObject({ parentId: org.course.id });
  });

  it('HOD of the parent course manages everything under it; a branch covers its sub-courses', async () => {
    const bt = await programme();
    const head = await createUser(prisma, org.org.id, { email: 'rakesh.bisht@gehu.ac.in', role: 'HEAD' });
    await prisma.unitMember.create({ data: { unitId: bt.id, userId: head.id, memberRole: 'HEAD' } });
    const { token } = await login(app, head.email);
    const report = await http().get('/api/v1/reports/course').set('Authorization', `Bearer ${token}`).expect(200);
    expect(report.body.filters.sections.map((s: { id: string }) => s.id).sort()).toEqual([org.secA.id, org.secB.id].sort());

    const t = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    await asAdmin(http().put(`/api/v1/admin/users/${t.id}/teaching`)).send({ courseIds: [bt.id], subjectIds: [org.subject.id] }).expect(200);
    const r = await asAdmin(http().post(`/api/v1/admin/users/${t.id}/teaching/assignments`)).send({ subjectId: org.subject.id, sectionIds: [org.secA.id] }).expect(201);
    expect(r.body.assignments[0]).toMatchObject({ courseId: org.course.id, courseIds: [org.course.id, bt.id] });
    // The B.Tech branch is still in use by that class.
    await asAdmin(http().put(`/api/v1/admin/users/${t.id}/teaching`)).send({ courseIds: [], subjectIds: [org.subject.id] }).expect(409);
  });

  it('roster CSV: a shared course name is refused, the path form and unique names work', async () => {
    const mk = async (parentId: string, type: 'COURSE' | 'YEAR' | 'SECTION', name: string, shortName = name) =>
      (await post({ parentId, name, shortName, type }).expect(201)).body as { id: string };
    const bt = await mk(org.root.id, 'COURSE', 'B.Tech');
    const mt = await mk(org.root.id, 'COURSE', 'M.Tech');
    for (const p of [bt, mt]) {
      const ece = await mk(p.id, 'COURSE', 'ECE');
      const y = await mk(ece.id, 'YEAR', '2023');
      await mk(y.id, 'SECTION', 'Section A', 'A');
    }
    const csv = [
      'email,name,enrollment_id,role,course,year,section,subject',
      'aman.230111501@gehu.ac.in,Aman,230111501,student,ECE,2023,A,', // 2 ambiguous
      'bina.230111502@gehu.ac.in,Bina,230111502,student,B.Tech/ECE,2023,A,', // 3 path form
      'chetan.230111503@gehu.ac.in,Chetan,230111503,student,B.Tech,2023,A,', // 4 holds courses
      'rakesh.bisht@gehu.ac.in,Prof. Rakesh Bisht,,head,B.Tech,,,', // 5 head of the programme
    ].join('\n');
    const r = await asAdmin(http().post('/api/v1/admin/roster/validate')).attach('file', Buffer.from(csv), 'nested.csv').expect(201);
    const row = (n: number) => r.body.rows.find((x: { row: number }) => x.row === n);
    expect(row(2)).toMatchObject({ status: 'invalid', notes: 'Course “ECE” matches 2 courses: write it as b-tech/ece or m-tech/ece.' });
    expect(row(3).status).toBe('valid');
    expect(row(4)).toMatchObject({ status: 'invalid', notes: 'B.Tech holds courses, not years: name one of them, e.g. b-tech/ece.' });
    expect(row(5)).toMatchObject({ status: 'valid', notes: 'Head of course' });
  });
});

describe('teacher teaching profile', () => {
  const profile = (id: string) => asAdmin(http().get(`/api/v1/admin/users/${id}/teaching`));

  it('admin only; faculty and heads only; options list branches → years → sections and all subjects', async () => {
    const t = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    const s = await createUser(prisma, org.org.id, { email: 'piyushnaula.230111547@gehu.ac.in', role: 'STUDENT', enrollmentId: '230111547' });
    const r = await profile(t.id).expect(200);
    expect(r.body).toMatchObject({ teacher: { id: t.id, role: 'FACULTY' }, courses: [], subjects: [], assignments: [] });
    expect(r.body.options.courses).toEqual([
      expect.objectContaining({ id: org.course.id, years: [expect.objectContaining({ id: org.year.id, sections: expect.arrayContaining([{ id: org.secA.id, name: 'A' }]) })] }),
    ]);
    expect(r.body.options.subjects.map((x: { shortName: string }) => x.shortName)).toEqual(['DBMS']);
    await profile(s.id).expect(422);
    const faculty = await login(app, t.email);
    await http().get(`/api/v1/admin/users/${t.id}/teaching`).set('Authorization', `Bearer ${faculty.token}`).expect(403);
  });

  it('branch and can-teach rules: one subject in several sections; other branches and subjects refused', async () => {
    const t = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    const os = await prisma.subject.create({ data: { orgId: org.org.id, code: 'TCS-502', name: 'Operating Systems', shortName: 'OS' } });
    const ece = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'COURSE', name: 'B.Tech ECE', shortName: 'ECE', path: 'gehu/ece', parentId: org.root.id } });
    const eceYear = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'YEAR', name: '2023', shortName: '2023', path: 'gehu/ece/2023', parentId: ece.id } });
    const eceA = await prisma.orgUnit.create({ data: { orgId: org.org.id, type: 'SECTION', name: 'A', shortName: 'A', path: 'gehu/ece/2023/a', parentId: eceYear.id } });

    await asAdmin(http().put(`/api/v1/admin/users/${t.id}/teaching`)).send({ courseIds: [org.course.id], subjectIds: [org.subject.id] }).expect(200);
    const r = await asAdmin(http().post(`/api/v1/admin/users/${t.id}/teaching/assignments`)).send({ subjectId: org.subject.id, sectionIds: [org.secA.id, org.secB.id] }).expect(201);
    expect(r.body.assignments.map((a: { section: string; subject: { shortName: string } }) => `${a.section} ${a.subject.shortName}`)).toEqual(['B.Tech CSE · 2023 · A DBMS', 'B.Tech CSE · 2023 · B DBMS']);
    expect(await prisma.unitMember.count({ where: { userId: t.id, memberRole: 'TEACHER' } })).toBe(2);
    // Assigning the same again only skips (no duplicates, no error).
    await asAdmin(http().post(`/api/v1/admin/users/${t.id}/teaching/assignments`)).send({ subjectId: org.subject.id, sectionIds: [org.secA.id] }).expect(201);
    expect(await prisma.teachingAssignment.count({ where: { teacherId: t.id } })).toBe(2);

    const notCanTeach = await asAdmin(http().post(`/api/v1/admin/users/${t.id}/teaching/assignments`)).send({ subjectId: os.id, sectionIds: [org.secA.id] }).expect(422);
    expect(notCanTeach.body.error.message).toMatch(/can teach/);
    const otherBranch = await asAdmin(http().post(`/api/v1/admin/users/${t.id}/teaching/assignments`)).send({ subjectId: org.subject.id, sectionIds: [eceA.id] }).expect(422);
    expect(otherBranch.body.error.message).toMatch(/B\.Tech ECE is not one of/);
    // A year or a course id is not a section.
    await asAdmin(http().put(`/api/v1/admin/users/${t.id}/teaching`)).send({ courseIds: [org.year.id], subjectIds: [] }).expect(422);
  });

  it('removing a branch or subject still used by a class is refused until the class is removed; changes are audited', async () => {
    const t = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    await asAdmin(http().put(`/api/v1/admin/users/${t.id}/teaching`)).send({ courseIds: [org.course.id], subjectIds: [org.subject.id] }).expect(200);
    const r = await asAdmin(http().post(`/api/v1/admin/users/${t.id}/teaching/assignments`)).send({ subjectId: org.subject.id, sectionIds: [org.secA.id] }).expect(201);
    const blocked = await asAdmin(http().put(`/api/v1/admin/users/${t.id}/teaching`)).send({ courseIds: [org.course.id], subjectIds: [] }).expect(409);
    expect(blocked.body.error.message).toMatch(/still teaches B\.Tech CSE · 2023 · A · DBMS/);
    await asAdmin(http().delete(`/api/v1/admin/users/${t.id}/teaching/assignments/${r.body.assignments[0].id}`)).expect(200);
    expect(await prisma.unitMember.count({ where: { userId: t.id, unitId: org.secA.id } })).toBe(0);
    const after = await asAdmin(http().put(`/api/v1/admin/users/${t.id}/teaching`)).send({ courseIds: [], subjectIds: [] }).expect(200);
    expect(after.body).toMatchObject({ courses: [], subjects: [], assignments: [] });
    expect(await prisma.auditLog.count({ where: { action: 'teaching.profile', entityId: t.id } })).toBe(2);
    expect(await prisma.auditLog.count({ where: { action: { in: ['teaching.assign', 'teaching.remove'] } } })).toBe(2);
  });
});

describe('roster import', () => {
  const csv = [
    'email,name,enrollment_id,role,course,year,section,subject',
    'piyushnaula.230111547@gehu.ac.in,Piyush Naula,230111547,student,B.Tech CSE,2023,B,', // 2 valid
    'meera.joshi@gehu.ac.in,Dr. Meera Joshi,,faculty,B.Tech CSE,2023,"A, B",DBMS', // 3 valid faculty
    'rohit.k99@gmail.com,Rohit K,230111599,student,B.Tech CSE,2023,B,', // 4 invalid domain
    'snehathapa.230111566@gehu.ac.in,Sneha Thapa,230111656,student,B.Tech CSE,2023,B,', // 5 mismatch
    'piyushnaula.230111547@gehu.ac.in,Piyush Again,230111547,student,B.Tech CSE,2023,B,', // 6 duplicate
    'anita.semwal@gehu.ac.in,Dr. Anita Semwal,,faculty,B.Tech CSE,2023,D,DBMS', // 7 missing section
    'deepak.joshi@gehu.ac.in,Mr. Deepak Joshi,,faculty,B.Tech CSE,2023,A,', // 8 faculty without subject
    'rakesh.bisht@gehu.ac.in,Prof. Rakesh Bisht,,head,B.Tech CSE,,,', // 9 head valid
    'x.y@gehu.ac.in,X Y,,admin,B.Tech CSE,2023,A,', // 10 admin not importable
  ].join('\n');

  it('validates every row and reports problems without writing anything', async () => {
    const r = await asAdmin(http().post('/api/v1/admin/roster/validate')).attach('file', Buffer.from(csv), 'btech-2023.csv').expect(201);
    expect(r.body.totals).toEqual({ rows: 9, valid: 3, invalid: 4, duplicates: 1, mismatch: 1, importable: 4 });
    const note = (row: number) => r.body.rows.find((x: { row: number }) => x.row === row).notes;
    expect(note(4)).toBe('Not a @gehu.ac.in email.');
    expect(note(5)).toBe('Email says 230111566, row says 230111656. Imported and flagged.');
    expect(note(6)).toBe('Same email as row 2 — skipped.');
    expect(note(7)).toBe('Section D does not exist. Create it first.');
    expect(note(8)).toBe('Subject is required for faculty.');
    expect(note(9)).toBe('Head of course');
    expect(await prisma.rosterEntry.count()).toBe(0);
  });

  it('commit applies valid + mismatch rows (moves, teaching, head, flags), and undo restores everything', async () => {
    // Existing users: Piyush currently in Section A (will move to B), Meera faculty, Sneha student (ID mismatch).
    const piyush = await createUser(prisma, org.org.id, { email: 'piyushnaula.230111547@gehu.ac.in', sectionId: org.secA.id, enrollmentId: '230111547' });
    const meera = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    const sneha = await createUser(prisma, org.org.id, { email: 'snehathapa.230111566@gehu.ac.in', sectionId: org.secB.id });
    await prisma.user.update({ where: { id: sneha.id }, data: { emailEnrollmentId: '230111566', enrollmentId: null } });
    await prisma.conversation.createMany({ data: [{ type: 'SECTION', unitId: org.secA.id, title: 'A' }, { type: 'SECTION', unitId: org.secB.id, title: 'B' }] });

    const v = await asAdmin(http().post('/api/v1/admin/roster/validate')).attach('file', Buffer.from(csv), 'btech-2023.csv').expect(201);
    await asAdmin(http().post(`/api/v1/admin/roster/imports/${v.body.id}/commit`)).expect(202);
    const again = await asAdmin(http().post(`/api/v1/admin/roster/imports/${v.body.id}/commit`));
    expect(again.status).toBe(409);
    // The worker would run this; call the service directly in tests.
    const result = await app.get(RosterService).apply(v.body.id, adminId, org.org.id);
    expect(result).toMatchObject({ imported: 4, moved: 1, flagged: 1 });

    expect(await prisma.unitMember.findFirst({ where: { userId: piyush.id, memberRole: 'STUDENT' } })).toMatchObject({ unitId: org.secB.id });
    expect(await prisma.teachingAssignment.count({ where: { teacherId: meera.id } })).toBe(2);
    // The roster row is the admin's decision: it also grants the branch and the subject.
    expect(await prisma.teacherCourse.count({ where: { teacherId: meera.id, courseId: org.course.id } })).toBe(1);
    expect(await prisma.teacherSubject.count({ where: { teacherId: meera.id, subjectId: org.subject.id } })).toBe(1);
    expect(await prisma.adminFlag.count({ where: { userId: sneha.id, type: 'ID_MISMATCH', status: 'OPEN' } })).toBe(1);
    // Head row: roster entry records the course for when Prof. Bisht signs up.
    const head = await prisma.rosterEntry.findFirstOrThrow({ where: { email: 'rakesh.bisht@gehu.ac.in' } });
    expect(head.extra).toEqual({ headOf: org.course.id });
    expect(await prisma.auditLog.count({ where: { action: 'roster.import' } })).toBe(1);

    await asAdmin(http().post(`/api/v1/admin/roster/imports/${v.body.id}/undo`)).expect(201);
    expect(await prisma.unitMember.findFirst({ where: { userId: piyush.id, memberRole: 'STUDENT' } })).toMatchObject({ unitId: org.secA.id });
    expect(await prisma.teachingAssignment.count({ where: { teacherId: meera.id } })).toBe(0);
    expect(await prisma.rosterEntry.count()).toBe(0);
  });

  it('rejects a CSV without the required columns', async () => {
    const r = await asAdmin(http().post('/api/v1/admin/roster/validate')).attach('file', Buffer.from('a,b\n1,2'), 'x.csv');
    expect(r.status).toBe(400);
  });
});

describe('approvals, roles, blocking, mismatch', () => {
  it('approving a pending sign-up activates them, adds a roster entry and section membership; rejecting removes them', async () => {
    const p1 = await createUser(prisma, org.org.id, { email: 'kavyarawat.240121088@gehu.ac.in', status: 'PENDING' });
    const p2 = await createUser(prisma, org.org.id, { email: 'sahil.kumar@gehu.ac.in', status: 'PENDING' });
    const list = await asAdmin(http().get('/api/v1/admin/approvals')).expect(200);
    expect(list.body).toHaveLength(2);
    const noSection = await asAdmin(http().post(`/api/v1/admin/approvals/${p1.id}`)).send({ decision: 'APPROVE', role: 'STUDENT' });
    expect(noSection.status).toBe(422);
    await asAdmin(http().post(`/api/v1/admin/approvals/${p1.id}`)).send({ decision: 'APPROVE', role: 'STUDENT', sectionId: org.secA.id }).expect(201);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: p1.id } })).toMatchObject({ status: 'ACTIVE', approvedById: adminId });
    expect(await prisma.rosterEntry.count({ where: { email: p1.email, sectionId: org.secA.id } })).toBe(1);
    await asAdmin(http().post(`/api/v1/admin/approvals/${p2.id}`)).send({ decision: 'REJECT', reason: 'not a student' }).expect(201);
    expect(await prisma.user.count({ where: { id: p2.id } })).toBe(0);
    const twice = await asAdmin(http().post(`/api/v1/admin/approvals/${p2.id}`)).send({ decision: 'REJECT' });
    expect(twice.status).toBe(404);
  });

  it('section move updates membership and keeps the session; a staff role change invalidates live tokens', async () => {
    const s = await createUser(prisma, org.org.id, { email: 'aman.rawat@gehu.ac.in', sectionId: org.secA.id });
    const { token } = await login(app, s.email);
    await asAdmin(http().patch(`/api/v1/admin/users/${s.id}`)).send({ sectionId: org.secB.id }).expect(200);
    expect(await prisma.unitMember.findFirst({ where: { userId: s.id } })).toMatchObject({ unitId: org.secB.id });
    await http().get('/api/v1/me').set('Authorization', `Bearer ${token}`).expect(200);
    // Role changes stay inside the staff category (student ↔ staff: see staff-accounts.int-spec).
    const f = await createUser(prisma, org.org.id, { email: 'meera.joshi@gehu.ac.in', role: 'FACULTY' });
    const staff = await login(app, f.email);
    await asAdmin(http().patch(`/api/v1/admin/users/${f.id}`)).send({ role: 'ADMIN' }).expect(200);
    await http().get('/api/v1/me').set('Authorization', `Bearer ${staff.token}`).expect(401);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: f.id } })).toMatchObject({ role: 'ADMIN', roleOverridden: true });
    expect(await prisma.auditLog.count({ where: { action: 'user.role', entityId: f.id } })).toBe(1);
  });

  it('head role needs a course; admins cannot demote themselves', async () => {
    const f = await createUser(prisma, org.org.id, { email: 'rakesh.bisht@gehu.ac.in', role: 'FACULTY' });
    expect((await asAdmin(http().patch(`/api/v1/admin/users/${f.id}`)).send({ role: 'HEAD' })).status).toBe(422);
    await asAdmin(http().patch(`/api/v1/admin/users/${f.id}`)).send({ role: 'HEAD', courseId: org.course.id }).expect(200);
    expect(await prisma.unitMember.count({ where: { userId: f.id, unitId: org.course.id, memberRole: 'HEAD' } })).toBe(1);
    expect((await asAdmin(http().patch(`/api/v1/admin/users/${adminId}`)).send({ role: 'FACULTY' })).status).toBe(422);
  });

  it('blocking signs the person out and stops sign-in; unblock restores it', async () => {
    const s = await createUser(prisma, org.org.id, { email: 'rahul.negi@gehu.ac.in', sectionId: org.secB.id });
    const { token } = await login(app, s.email);
    await asAdmin(http().post(`/api/v1/admin/users/${s.id}/block`)).send({ reason: 'shared device' }).expect(204);
    await http().get('/api/v1/me').set('Authorization', `Bearer ${token}`).expect(401);
    expect((await http().post('/api/v1/auth/login').send({ email: s.email, password: PASSWORD })).body.error.code).toBe('ACCOUNT_BLOCKED');
    await asAdmin(http().post(`/api/v1/admin/users/${s.id}/unblock`)).expect(204);
    await http().post('/api/v1/auth/login').send({ email: s.email, password: PASSWORD }).expect(200);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.block' } });
    expect(audit.note).toBe('shared device');
  });

  it('resolving an ID mismatch with the email ID clears the attendance gate', async () => {
    const s = await createUser(prisma, org.org.id, { email: 'snehathapa.230111566@gehu.ac.in', sectionId: org.secB.id });
    await prisma.user.update({ where: { id: s.id }, data: { emailEnrollmentId: '230111566', enrollmentId: '230111656', idMismatch: true } });
    const flag = await prisma.adminFlag.create({ data: { type: 'ID_MISMATCH', userId: s.id } });
    await asAdmin(http().post(`/api/v1/admin/flags/${flag.id}/resolve`)).send({ resolution: 'USE_EMAIL' }).expect(201);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ enrollmentId: '230111566', idMismatch: false });
  });

  it('users list searches by name / email / enrollment id', async () => {
    await createUser(prisma, org.org.id, { email: 'piyushnaula.230111547@gehu.ac.in', name: 'Piyush Naula', sectionId: org.secB.id, enrollmentId: '230111547' });
    await createUser(prisma, org.org.id, { email: 'neha.bhatt@gehu.ac.in', name: 'Neha Bhatt', sectionId: org.secB.id });
    const byId = await asAdmin(http().get('/api/v1/admin/users?q=2301115')).expect(200);
    expect(byId.body.items.map((u: { name: string }) => u.name)).toEqual(['Piyush Naula']);
    const byName = await asAdmin(http().get('/api/v1/admin/users?q=neha&role=STUDENT')).expect(200);
    expect(byName.body.items).toHaveLength(1);
  });
});

describe('policies, feature flags, audit', () => {
  it('saving a policy creates a new version with an audit diff; invalid values are refused', async () => {
    const changed = { ...DEFAULT_POLICY, attendance: { lowWarningPct: 80 } };
    const r = await asAdmin(http().put('/api/v1/admin/policies')).send(changed).expect(200);
    expect(r.body.version).toBe(2);
    expect(r.body.policy.attendance.lowWarningPct).toBe(80);
    expect(r.body.policy).not.toHaveProperty('gps');
    const a = await prisma.auditLog.findFirstOrThrow({ where: { action: 'policy.update' } });
    expect(a.summary).toContain('attendance.lowWarningPct 75 → 80');
    const bad = await asAdmin(http().put('/api/v1/admin/policies')).send({ ...DEFAULT_POLICY, attendance: { lowWarningPct: 30 } });
    expect(bad.status).toBe(400);
  });

  it('feature switches are audited', async () => {
    await asAdmin(http().put('/api/v1/admin/feature-flags')).send({ canvas: false }).expect(200);
    expect(await prisma.featureFlag.findUnique({ where: { key: 'canvas' } })).toMatchObject({ enabled: false });
    expect(await prisma.auditLog.count({ where: { action: 'flag.toggle' } })).toBe(1);
  });

  it('audit log filters by action group and is append-only at the database level', async () => {
    await prisma.auditLog.createMany({
      data: [
        { action: 'user.role', entityType: 'user', summary: 'x faculty → head' },
        { action: 'roster.import', entityType: 'roster_import', summary: 'file.csv · 10 imported' },
      ],
    });
    const r = await asAdmin(http().get('/api/v1/admin/audit?action=roster')).expect(200);
    expect(r.body.items.map((i: { action: string }) => i.action)).toEqual(['roster.import']);
    await expect(prisma.auditLog.updateMany({ data: { summary: 'tampered' } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.deleteMany({})).rejects.toThrow(/append-only/);
  });
});
