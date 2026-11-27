import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import './env';

/** Brings the test database schema up to date once per test run. */
export default async function globalSetup() {
  execSync('npx prisma migrate deploy', {
    cwd: resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
    stdio: 'pipe',
  });
}
