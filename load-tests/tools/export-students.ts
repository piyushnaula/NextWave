/**
 * Writes load-tests/data/students.csv (email,section_id) from a database the load test will hit,
 * for the k6 scripts. Run from apps/api so Prisma and the env are available:
 *
 *   cd apps/api && npx dotenv -e ../../.env -- tsx ../../load-tests/tools/export-students.ts
 *
 * The folder is git-ignored: even seeded emails are personal-looking data, keep them local.
 * Never point this at production; load tests run against a staging copy.
 */
import { PrismaClient } from '@prisma/client';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

async function main() {
  const prisma = new PrismaClient();
  const rows = await prisma.unitMember.findMany({
    where: { memberRole: 'STUDENT', user: { status: 'ACTIVE', onboardedAt: { not: null } }, unit: { type: 'SECTION', archivedAt: null } },
    select: { unitId: true, user: { select: { email: true } } },
    orderBy: [{ unitId: 'asc' }, { user: { email: 'asc' } }],
  });
  await prisma.$disconnect();
  const out = resolve(__dirname, '../data/students.csv');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, ['email,section_id', ...rows.map((r) => `${r.user.email},${r.unitId}`)].join('\n') + '\n');
  console.log(`${rows.length} students → ${out}`);
}

void main();
