import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { DEFAULT_POLICY } from '@nextwave/shared';
import { PrismaClient, Role, UnitType } from '@prisma/client';
import cookieParser from 'cookie-parser';
import Redis from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module';

export const PASSWORD = 'Testpass123';
let passwordHashCache: string | null = null;
export const passwordHash = async () => (passwordHashCache ??= await hash(PASSWORD));

export async function createApp(): Promise<INestApplication> {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication({ logger: false });
  app.setGlobalPrefix('api/v1', { exclude: ['metrics'] });
  app.use(cookieParser());
  await app.init();
  return app;
}

/** Empties every table (TRUNCATE skips the audit-log row trigger) and the test Redis DB. */
export async function resetDb(prisma: PrismaClient) {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  const redis = new Redis(process.env.REDIS_URL!);
  await redis.flushdb();
  await redis.quit();
}

/** Minimal org fixture: university → course → year → two sections, one teacher, students. */
export async function seedOrg(prisma: PrismaClient) {
  const org = await prisma.organization.create({ data: { name: 'GEHU', emailDomain: 'gehu.ac.in' } });
  await prisma.policyVersion.create({ data: { orgId: org.id, version: 1, data: DEFAULT_POLICY } });
  const unit = (type: UnitType, name: string, path: string, parentId?: string) =>
    prisma.orgUnit.create({ data: { orgId: org.id, type, name, shortName: name, path, parentId } });
  const root = await unit('UNIVERSITY', 'GEHU', 'gehu');
  const course = await unit('COURSE', 'B.Tech CSE', 'gehu/btech', root.id);
  const year = await unit('YEAR', '2023', 'gehu/btech/2023', course.id);
  const secA = await unit('SECTION', 'A', 'gehu/btech/2023/a', year.id);
  const secB = await unit('SECTION', 'B', 'gehu/btech/2023/b', year.id);
  const subject = await prisma.subject.create({ data: { orgId: org.id, code: 'TCS-501', name: 'DBMS', shortName: 'DBMS' } });
  return { org, root, course, year, secA, secB, subject };
}

export async function createUser(
  prisma: PrismaClient,
  orgId: string,
  opts: { email: string; name?: string; role?: Role; sectionId?: string; enrollmentId?: string; status?: 'ACTIVE' | 'PENDING' | 'BLOCKED'; onboarded?: boolean },
) {
  const user = await prisma.user.create({
    data: {
      orgId,
      email: opts.email,
      name: opts.name ?? opts.email.split('@')[0]!,
      role: opts.role ?? 'STUDENT',
      status: opts.status ?? 'ACTIVE',
      enrollmentId: opts.enrollmentId,
      emailEnrollmentId: opts.enrollmentId,
      passwordHash: await passwordHash(),
      onboardedAt: opts.onboarded === false ? null : new Date(),
    },
  });
  if (opts.sectionId) {
    await prisma.unitMember.create({
      data: { unitId: opts.sectionId, userId: user.id, memberRole: opts.role === 'FACULTY' ? 'TEACHER' : 'STUDENT' },
    });
  }
  return user;
}

export async function login(app: INestApplication, email: string, password = PASSWORD) {
  const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
  return { token: res.body.accessToken as string, cookie: res.headers['set-cookie'] as unknown as string[], body: res.body };
}
