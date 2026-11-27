import { INestApplication } from '@nestjs/common';
import { DEFAULT_POLICY } from '@nextwave/shared';
import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { LiveKitService } from '../src/modules/meetings/livekit.service';
import { BackupService } from '../src/modules/ops/backup.service';
import { RetentionService } from '../src/modules/ops/retention.service';
import { PrismaService } from '../src/database/prisma.service';
import { PolicyService } from '../src/policy/policy.service';
import { StorageService } from '../src/storage/storage.service';
import { createApp, createUser, login, resetDb, seedOrg } from './helpers';

const prisma = new PrismaClient();
let app: INestApplication;
let org: Awaited<ReturnType<typeof seedOrg>>;
type Who = { id: string; token: string };
const http = () => request(app.getHttpServer());
const auth = (w: { token: string }) => ({ Authorization: `Bearer ${w.token}` });
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
let n = 0;

async function person(
  role: 'STUDENT' | 'FACULTY' | 'ADMIN' = 'STUDENT',
  sectionId?: string,
): Promise<Who> {
  n++;
  const u = await createUser(prisma, org.org.id, {
    email: `s${n}.2301117${String(n).padStart(2, '0')}@gehu.ac.in`,
    role,
    sectionId,
    enrollmentId: `2301117${String(n).padStart(2, '0')}`,
  });
  return { id: u.id, token: (await login(app, u.email)).token };
}

async function setPolicy(patch: Partial<typeof DEFAULT_POLICY.retention>) {
  await prisma.policyVersion.create({
    data: {
      orgId: org.org.id,
      version: 2,
      data: { ...DEFAULT_POLICY, retention: { ...DEFAULT_POLICY.retention, ...patch } },
    },
  });
  await app.get(PolicyService).invalidate(org.org.id);
}

async function rollCallSession(teacherId: string, daysAgo: number, studentId: string) {
  const opensAt = ago(daysAgo);
  const s = await prisma.attendanceSession.create({
    data: {
      sectionId: org.secA.id,
      subjectId: org.subject.id,
      teacherId,
      mode: 'ROLL_CALL',
      opensAt,
      closesAt: opensAt,
      closedAt: opensAt,
      status: 'FINAL',
      rosterCount: 1,
    },
  });
  await prisma.attendanceRecord.create({
    data: { sessionId: s.id, studentId, status: 'ABSENT', decidedBy: 'TEACHER', reasonCodes: ['ROLL_CALL'] },
  });
  return s;
}

beforeAll(async () => {
  app = await createApp();
  // LiveKit is not part of this suite; the System page must still load without it.
  jest.spyOn(app.get(LiveKitService), 'roomCount').mockRejectedValue(new Error('down'));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  org = await seedOrg(prisma);
  n = 0;
});

describe('retention', () => {
  it('chat: deletes messages past the retention, keeps newer ones (replies lose their quote); hourly cleanup removes unused files', async () => {
    const a = await person('STUDENT', org.secA.id);
    const conv = await prisma.conversation.create({
      data: { type: 'SECTION', unitId: org.secA.id, title: 'A' },
    });
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: a.id } });
    const file = await prisma.media.create({
      data: {
        ownerId: a.id,
        storageKey: `chat/${a.id}/old.png`,
        fileName: 'old.png',
        mimeType: 'image/png',
        sizeBytes: 10,
        purpose: 'CHAT',
        status: 'READY',
        createdAt: ago(800),
      },
    });
    const oldMsg = await prisma.message.create({
      data: {
        conversationId: conv.id,
        seq: 1,
        senderId: a.id,
        body: 'old',
        mediaId: file.id,
        type: 'IMAGE',
        createdAt: ago(800),
      },
    });
    const reply = await prisma.message.create({
      data: {
        conversationId: conv.id,
        seq: 2,
        senderId: a.id,
        body: 'new',
        replyToId: oldMsg.id,
        createdAt: ago(1),
      },
    });
    const stale = await prisma.media.create({
      data: {
        ownerId: a.id,
        storageKey: `chat/${a.id}/abandoned.pdf`,
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        purpose: 'CHAT',
        status: 'UPLOADING',
        createdAt: ago(2),
      },
    });
    const fresh = await prisma.media.create({
      data: {
        ownerId: a.id,
        storageKey: `chat/${a.id}/fresh.pdf`,
        fileName: 'f.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        purpose: 'CHAT',
        status: 'READY',
      },
    });
    const deleted: string[] = [];
    jest
      .spyOn(app.get(StorageService), 'delete')
      .mockImplementation(async (k: string) => void deleted.push(k));

    expect(await app.get(RetentionService).purgeChat()).toEqual({ messages: 1 });
    expect(await prisma.message.findUnique({ where: { id: oldMsg.id } })).toBeNull();
    expect(await prisma.message.findUniqueOrThrow({ where: { id: reply.id } })).toMatchObject({
      body: 'new',
      replyToId: null,
    });

    const c = await app.get(RetentionService).cleanup();
    expect(c.uploads).toBe(2); // the old message's file + the abandoned upload
    expect(deleted.sort()).toEqual([file.storageKey, stale.storageKey].sort());
    expect(await prisma.media.findUnique({ where: { id: fresh.id } })).not.toBeNull();
  });

  it('canvas: removes boards of meetings that ended before the window (and their snapshot files)', async () => {
    const t = await person('FACULTY');
    const mk = async (endedDaysAgo: number) => {
      const m = await prisma.meeting.create({
        data: {
          hostId: t.id,
          title: 'x',
          access: 'ORG',
          status: 'ENDED',
          mediaRoomName: `r-${endedDaysAgo}`,
          startsAt: ago(endedDaysAgo),
          endedAt: ago(endedDaysAgo),
        },
      });
      return prisma.canvasBoard.create({
        data: { meetingId: m.id, snapshotKey: `canvas/${m.id}/final.json` },
      });
    };
    const old = await mk(200);
    const recent = await mk(30);
    const deleted: string[] = [];
    jest
      .spyOn(app.get(StorageService), 'delete')
      .mockImplementation(async (k: string) => void deleted.push(k));
    expect(await app.get(RetentionService).purgeCanvas()).toEqual({ boards: 1 });
    expect(await prisma.canvasBoard.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.canvasBoard.findUnique({ where: { id: recent.id } })).not.toBeNull();
    expect(deleted).toEqual([old.snapshotKey]);
  });

  it('expired mutes are cleared; active ones stay; expired sign-in codes and sessions go after a grace period', async () => {
    const a = await person('STUDENT', org.secA.id);
    const b = await person('STUDENT', org.secA.id);
    const conv = await prisma.conversation.create({
      data: { type: 'SECTION', unitId: org.secA.id, title: 'A' },
    });
    await prisma.conversationMember.createMany({
      data: [
        {
          conversationId: conv.id,
          userId: a.id,
          postMutedUntil: ago(0.01),
          muteReason: 'spam',
          mutedById: b.id,
        },
        {
          conversationId: conv.id,
          userId: b.id,
          postMutedUntil: new Date(Date.now() + DAY),
          muteReason: 'spam',
        },
      ],
    });
    expect(await app.get(RetentionService).expireMutes()).toEqual({ posts: 1, notifications: 0 });
    expect(await prisma.conversationMember.findFirst({ where: { userId: a.id } })).toMatchObject({
      postMutedUntil: null,
      muteReason: null,
      mutedById: null,
    });
    expect(
      (await prisma.conversationMember.findFirst({ where: { userId: b.id } }))!.postMutedUntil,
    ).not.toBeNull();

    await prisma.otpChallenge.create({
      data: {
        email: 'x@gehu.ac.in',
        purpose: 'SIGNUP',
        codeHash: 'h',
        expiresAt: ago(8),
        lastSentAt: ago(8),
      },
    });
    await prisma.authSession.create({
      data: { userId: a.id, familyId: a.id, refreshHash: 'old', expiresAt: ago(8) },
    });
    await prisma.authSession.create({
      data: {
        userId: a.id,
        familyId: a.id,
        refreshHash: 'revoked',
        revokedAt: ago(9),
        expiresAt: new Date(Date.now() + DAY),
      },
    });
    const c = await app.get(RetentionService).cleanup();
    expect(c).toMatchObject({ codes: 1, sessions: 1 });
    // Revoked but unexpired rows stay so a replayed refresh token is still recognised as reuse.
    expect(
      await prisma.authSession.findUnique({ where: { refreshHash: 'revoked' } }),
    ).not.toBeNull();
  });
});

describe('appeal window follows the policy', () => {
  it('a 3-day window rejects a 5-day-old class and my attendance stops offering the appeal', async () => {
    const t = await person('FACULTY');
    const st = await person('STUDENT', org.secA.id);
    const s = await rollCallSession(t.id, 5, st.id);
    expect(
      (await http().get('/api/v1/attendance/me').set(auth(st)).expect(200)).body.records[0].appeal,
    ).toBe('CAN');
    await setPolicy({ appealWindowDays: 3 });
    expect(
      (await http().get('/api/v1/attendance/me').set(auth(st)).expect(200)).body.records[0].appeal,
    ).not.toBe('CAN');
    const r = await http()
      .post('/api/v1/attendance/appeals')
      .set(auth(st))
      .send({ sessionId: s.id, reasonCode: 'MARKED_WRONG', details: 'I was in the room.' })
      .expect(422);
    expect(r.body.error.message).toContain('3 days');
  });
});

describe('Admin › System', () => {
  it('admin only; services, jobs and backups load even with LiveKit down', async () => {
    const admin = await person('ADMIN');
    const student = await person('STUDENT');
    await http().get('/api/v1/admin/system').set(auth(student)).expect(403);
    const r = await http().get('/api/v1/admin/system').set(auth(admin)).expect(200);
    const tiles = Object.fromEntries(
      (r.body.services as { key: string; status: string }[]).map((s) => [s.key, s.status]),
    );
    expect(tiles).toMatchObject({ postgres: 'ok', redis: 'ok', livekit: 'down' });
    expect(r.body.videoDegraded).toBe(true);
    expect(r.body.kpis.chat.targetMs).toBe(300);
    expect(r.body.kpis.uptime.goalPct).toBe(99.5);
    expect(r.body.jobs.map((j: { name: string }) => j.name)).toEqual(
      expect.arrayContaining(['presence-decide', 'push', 'retention-chat', 'backup']),
    );
    expect(r.body.backups).toMatchObject({ lastBackup: null, restoreStaleDays: 30 });
  });

  it('still answers when Postgres fails mid-request: the tile turns red instead of the page', async () => {
    const admin = await person('ADMIN');
    const db = app.get(PrismaService);
    const spies = [
      jest.spyOn(db, '$queryRaw').mockRejectedValue(new Error('connection refused')),
      jest.spyOn(db.backupRun, 'findFirst').mockRejectedValue(new Error('connection refused')),
    ];
    try {
      const r = await http().get('/api/v1/admin/system').set(auth(admin)).expect(200);
      expect(r.body.services.find((t: { key: string }) => t.key === 'postgres')).toMatchObject({
        status: 'down',
      });
      expect(r.body.backups).toMatchObject({ lastBackup: null, recent: [] });
    } finally {
      for (const sp of spies) sp.mockRestore();
    }
  });

  it('validates queue and job names; restore tests cannot be retried blindly; manual purge is audited with the admin', async () => {
    const admin = await person('ADMIN');
    await http()
      .get('/api/v1/admin/system/jobs/nope/failed?name=push')
      .set(auth(admin))
      .expect(400);
    await http()
      .get('/api/v1/admin/system/jobs/notify/failed?name=Bad Name')
      .set(auth(admin))
      .expect(400);
    expect(
      (
        await http()
          .get('/api/v1/admin/system/jobs/notify/failed?name=push')
          .set(auth(admin))
          .expect(200)
      ).body,
    ).toEqual([]);
    await http()
      .post('/api/v1/admin/system/jobs/maintenance/retry-failed')
      .set(auth(admin))
      .send({ name: 'restore-test' })
      .expect(422);
    expect(
      (
        await http()
          .post('/api/v1/admin/system/jobs/notify/retry-failed')
          .set(auth(admin))
          .send({ name: 'push' })
          .expect(200)
      ).body,
    ).toEqual({ retried: 0 });
    // M11: exact locations are no longer collected, so there is nothing to purge.
    await http().post('/api/v1/admin/system/purge-locations').set(auth(admin)).expect(404);
    expect(
      await prisma.auditLog.findFirst({ where: { action: 'system.jobs.retry' } }),
    ).toMatchObject({ actorId: admin.id });
  });
});

// Needs the PostgreSQL client (or the compose container via PG_TOOLS_DOCKER); skipped otherwise.
const hasPgTools = (() => {
  try {
    if (process.env.PG_TOOLS_DOCKER)
      execFileSync('docker', ['exec', process.env.PG_TOOLS_DOCKER, 'pg_dump', '--version'], {
        stdio: 'ignore',
      });
    else execFileSync('pg_dump', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
(hasPgTools ? describe : describe.skip)('backups', () => {
  it('dumps the database to the backup bucket, then a restore test loads it into a scratch database', async () => {
    await person('ADMIN');
    const b = await app.get(BackupService).backup();
    expect(b).toMatchObject({ kind: 'BACKUP', status: 'ok' });
    expect(b.sizeBytes).toBeGreaterThan(1024);
    const t = await app.get(BackupService).restoreTest();
    expect(t).toMatchObject({ kind: 'RESTORE_TEST', status: 'ok' });
    expect(t.note).toMatch(/1 users/);
    const scratch = await prisma.$queryRaw<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM pg_database WHERE datname LIKE '%_restore_check'`;
    expect(scratch[0]!.n).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: { action: { in: ['backup.run', 'backup.restore_test'] } },
      }),
    ).toBe(2);
  }, 120_000);
});
