import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connect } from 'node:net';

const api = fileURLToPath(new URL('../../api/', import.meta.url));
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const run = (args: string[], env: Record<string, string> = {}, input?: string) =>
  execFileSync(npx, args, {
    cwd: api,
    env: { ...process.env, ...env },
    input,
    stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });

/** Empties every table (TRUNCATE skips the append-only audit trigger), keeping migrations. */
const TRUNCATE_ALL = `DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' LOOP
    EXECUTE 'TRUNCATE TABLE "' || r.tablename || '" RESTART IDENTITY CASCADE';
  END LOOP; END $$;`;

/**
 * Fresh, seeded e2e database for every run: create it if missing, apply migrations, empty it,
 * run the normal seed. Only `nextwave_e2e` is touched — never the dev or integration-test DB.
 * Runs as the first half of the e2e API's webServer command (Playwright starts web servers
 * before globalSetup), with DATABASE_URL / REDIS_URL already pointing at the e2e stores.
 */
async function prepare() {
  const url = process.env.DATABASE_URL ?? '';
  if (!/\/nextwave_e2e(\?|$)/.test(url))
    throw new Error(`Refusing to reset a non-e2e database: ${url}`);
  try {
    run(
      ['prisma', 'db', 'execute', '--url', url.replace('/nextwave_e2e', '/postgres'), '--stdin'],
      {},
      'CREATE DATABASE nextwave_e2e;',
    );
  } catch {
    // Already exists.
  }
  run(['prisma', 'migrate', 'deploy'], { DATABASE_URL: url });
  run(['prisma', 'db', 'execute', '--url', url, '--stdin'], {}, TRUNCATE_ALL);
  run(['tsx', 'prisma/seed.ts'], { DATABASE_URL: url });
  await flushRedisDb(process.env.REDIS_URL ?? '');
  console.log('e2e database ready');
}

/** FLUSHDB on the e2e Redis DB over a raw socket (no client library needed for one command). */
function flushRedisDb(redisUrl: string): Promise<void> {
  const u = new URL(redisUrl);
  const db = u.pathname.slice(1) || '0';
  const CRLF = '\r\n';
  const cmd = (...a: string[]) =>
    `*${a.length}${CRLF}${a.map((x) => `$${Buffer.byteLength(x)}${CRLF}${x}${CRLF}`).join('')}`;
  const replies = u.password ? 3 : 2;
  return new Promise((resolve, reject) => {
    const s = connect(Number(u.port || 6379), u.hostname, () => {
      s.write(
        (u.password ? cmd('AUTH', decodeURIComponent(u.password)) : '') +
          cmd('SELECT', db) +
          cmd('FLUSHDB'),
      );
    });
    let out = '';
    s.on('data', (b) => {
      out += b.toString();
      if (out.split(CRLF).length - 1 >= replies) {
        s.end();
        if (out.includes('-ERR')) reject(new Error(out));
        else resolve();
      }
    });
    s.on('error', reject);
  });
}

prepare().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
