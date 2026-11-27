/**
 * Clean start: empties the database and creates only the real accounts — no dummy people,
 * classes or activity. The organisation keeps just the GEHU university node; the admin builds
 * courses, sections and subjects from Admin › Org structure.
 *
 *   npm run db:bootstrap -- --wipe        (apps/api; reads the accounts' passwords from .env)
 *
 * Accounts (emails can be overridden with BOOTSTRAP_*_EMAIL):
 *   ADMIN   piyush.admin@gehu.ac.in            password BOOTSTRAP_ADMIN_PASSWORD
 *   STUDENT piyushnaula.230111547@gehu.ac.in   password BOOTSTRAP_USER_PASSWORD
 *   FACULTY meera.joshi@gehu.ac.in             password BOOTSTRAP_USER_PASSWORD
 *   HEAD    rakesh.bisht@gehu.ac.in            password BOOTSTRAP_USER_PASSWORD
 *
 * Kept: applied migrations and the backup history (`backup_runs`), plus the job queues in Redis
 * (only jobs that point at deleted rows are removed). Refuses to run with NODE_ENV=production.
 */
import { hash } from '@node-rs/argon2';
import { DEFAULT_POLICY, parseUniversityEmail } from '@nextwave/shared';
import { PrismaClient, Role } from '@prisma/client';
import { Queue } from 'bullmq';
import Redis from 'ioredis';

/** Never emptied: migration history and the record of backups taken before the wipe. */
const KEEP_TABLES = ['_prisma_migrations', 'backup_runs'];
/** Redis keys that belong to the queues / ops view, not to the deleted data. */
const KEEP_KEY_PREFIXES = ['bull:', 'jobstats:', 'hb:', 'uptime:'];
/** Queued jobs that would point at deleted meetings, sessions, notices or imports. */
const DATA_JOBS = new Set([
  'meeting-reminder',
  'recap-post',
  'presence-decide',
  'push',
  'flush',
  'commit',
]);
const QUEUES = ['maintenance', 'attendance', 'notify', 'canvas', 'roster', 'media'];

interface Account {
  email: string;
  name: string;
  role: Role;
  department: string;
  password: string;
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Set ${name} in .env (see .env.example).`);
  if (v.length < DEFAULT_POLICY.auth.passwordMinLength)
    throw new Error(
      `${name} must be at least ${DEFAULT_POLICY.auth.passwordMinLength} characters.`,
    );
  return v;
}

function accounts(): Account[] {
  const userPassword = required('BOOTSTRAP_USER_PASSWORD');
  const env = (k: string, d: string) => process.env[k] || d;
  return [
    {
      email: env('BOOTSTRAP_ADMIN_EMAIL', 'piyush.admin@gehu.ac.in'),
      name: 'Piyush (Admin)',
      role: 'ADMIN',
      department: 'Administration',
      password: required('BOOTSTRAP_ADMIN_PASSWORD'),
    },
    {
      email: env('BOOTSTRAP_STUDENT_EMAIL', 'piyushnaula.230111547@gehu.ac.in'),
      name: 'Piyush Naula',
      role: 'STUDENT',
      department: 'CSE',
      password: userPassword,
    },
    {
      email: env('BOOTSTRAP_FACULTY_EMAIL', 'meera.joshi@gehu.ac.in'),
      name: 'Dr. Meera Joshi',
      role: 'FACULTY',
      department: 'CSE',
      password: userPassword,
    },
    {
      email: env('BOOTSTRAP_HEAD_EMAIL', 'rakesh.bisht@gehu.ac.in'),
      name: 'Prof. Rakesh Bisht',
      role: 'HEAD',
      department: 'CSE',
      password: userPassword,
    },
  ];
}

async function wipe(prisma: PrismaClient) {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
  const list = tables
    .map((t) => t.tablename)
    .filter((t) => !KEEP_TABLES.includes(t))
    .map((t) => `"${t.replace(/"/g, '')}"`);
  // TRUNCATE (not DELETE) also skips the audit log's append-only trigger.
  if (list.length)
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list.join(', ')} RESTART IDENTITY CASCADE`);
  return list.length;
}

async function cleanRedis(url: string) {
  const redis = new Redis(url, { maxRetriesPerRequest: 2 });
  let removedKeys = 0;
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'COUNT', 1000);
    cursor = next;
    const drop = keys.filter((k) => !KEEP_KEY_PREFIXES.some((p) => k.startsWith(p)));
    if (drop.length) removedKeys += await redis.del(...drop);
  } while (cursor !== '0');
  let removedJobs = 0;
  for (const name of QUEUES) {
    // A connection we pass in is not closed by queue.close(); keep it to quit it ourselves.
    const conn = redis.duplicate();
    const q = new Queue(name, { connection: conn });
    for (const job of await q.getJobs(['delayed', 'waiting', 'failed', 'paused'])) {
      if (job && DATA_JOBS.has(job.name)) {
        await job.remove().catch(() => undefined);
        removedJobs++;
      }
    }
    await q.close();
    await conn.quit();
  }
  await redis.quit();
  return { removedKeys, removedJobs };
}

async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Refusing to run with NODE_ENV=production.');
  const wipeFirst = process.argv.includes('--wipe');
  const people = accounts();
  const prisma = new PrismaClient();
  try {
    if (wipeFirst) {
      const n = await wipe(prisma);
      const r = await cleanRedis(process.env.REDIS_URL ?? 'redis://localhost:6379');
      console.log(
        `Emptied ${n} tables; removed ${r.removedKeys} cache keys and ${r.removedJobs} queued jobs.`,
      );
    } else if (await prisma.organization.findFirst()) {
      console.log(
        'Bootstrap skipped: the database already has data (pass --wipe to empty it first).',
      );
      return;
    }

    const org = await prisma.organization.create({
      data: { name: 'Graphic Era Hill University', emailDomain: 'gehu.ac.in' },
    });
    await prisma.orgUnit.create({
      data: { orgId: org.id, type: 'UNIVERSITY', name: 'GEHU', shortName: 'GEHU', path: 'gehu' },
    });
    const now = new Date();
    const created = [];
    for (const p of people) {
      const enrollmentId = p.role === 'STUDENT' ? parseUniversityEmail(p.email).enrollmentId : null;
      const passwordHash = await hash(p.password, {
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
      });
      const u = await prisma.user.create({
        data: {
          orgId: org.id,
          email: p.email,
          name: p.name,
          role: p.role,
          status: 'ACTIVE',
          passwordHash,
          department: p.department,
          enrollmentId,
          emailEnrollmentId: enrollmentId,
          onboardedAt: now,
        },
      });
      await prisma.rosterEntry.create({
        data: {
          orgId: org.id,
          email: p.email,
          name: p.name,
          role: p.role,
          enrollmentId,
          department: p.department,
        },
      });
      await prisma.userSettings.create({ data: { userId: u.id } });
      created.push(u);
    }
    const admin = created.find((u) => u.role === 'ADMIN')!;
    await prisma.policyVersion.create({
      data: { orgId: org.id, version: 1, data: DEFAULT_POLICY, createdBy: admin.id },
    });
    for (const key of ['chat', 'canvas', 'meeting_attendance', 'push'])
      await prisma.featureFlag.create({ data: { key, enabled: true, updatedBy: admin.id } });
    await prisma.auditLog.create({
      data: {
        actorId: null,
        action: 'system.bootstrap',
        entityType: 'organization',
        entityId: org.id,
        summary: `clean start: ${created.length} accounts (${created.map((u) => u.role.toLowerCase()).join(', ')})`,
      },
    });
    for (const u of created) console.log(`  ${u.role.padEnd(7)} ${u.email}`);
    console.log('Done. Passwords are the BOOTSTRAP_* values in .env.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
