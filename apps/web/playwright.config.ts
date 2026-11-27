import { defineConfig, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * End-to-end journeys (05-implementation-plan "E2E"). The run never touches the dev data: it
 * starts its own API on :3100 against the `nextwave_e2e` database (reset + seeded by
 * e2e/prepare-db.ts) and Redis DB 2, and its own Vite server on :5174 proxying to that API.
 * Needs the dev infrastructure running (`npm run infra:up`): Postgres, Redis, storage,
 * Mailpit (sign-up codes) and LiveKit (meetings).
 *
 *   npm run test:e2e -w @nextwave/web                 # bundled Chromium (npx playwright install chromium)
 *   PW_CHANNEL=msedge npm run test:e2e -w @nextwave/web   # or an installed Edge / Chrome
 */
const root = fileURLToPath(new URL('../..', import.meta.url));
const dotenv = Object.fromEntries(
  readFileSync(`${root}.env`, 'utf8')
    .split(/\r?\n/)
    .map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => [m[1]!, m[2]!.replace(/^"|"$/g, '')]),
);
export const E2E = {
  apiPort: 3100,
  webPort: 5174,
  databaseUrl: (dotenv.DATABASE_URL ?? '').replace(/\/[^/?]+(\?|$)/, '/nextwave_e2e$1'),
  redisUrl: `${(dotenv.REDIS_URL ?? 'redis://localhost:6379').replace(/\/\d+$/, '')}/2`,
  mailpit: 'http://localhost:8025',
};

const apiEnv = {
  ...dotenv,
  NODE_ENV: 'development',
  API_PORT: String(E2E.apiPort),
  WEB_ORIGIN: `http://localhost:${E2E.webPort}`,
  DATABASE_URL: E2E.databaseUrl,
  REDIS_URL: E2E.redisUrl,
};

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${E2E.webPort}`,
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
    channel: process.env.PW_CHANNEL || undefined,
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    },
  },
  webServer: [
    {
      // A separate output folder, so the dev API's dist/ (watch mode) is never wiped.
      command: 'npx tsx ../web/e2e/prepare-db.ts && npx nest start -p tsconfig.e2e.json',
      cwd: `${root}apps/api`,
      env: apiEnv,
      url: `http://localhost:${E2E.apiPort}/api/v1/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: `npx vite --port ${E2E.webPort} --strictPort`,
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      env: { ...process.env, API_PROXY_TARGET: `http://localhost:${E2E.apiPort}` } as Record<
        string,
        string
      >,
      url: `http://localhost:${E2E.webPort}`,
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
