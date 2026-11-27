import { hash, verify } from '@node-rs/argon2';

/**
 * argon2id with OWASP-recommended minimums (19 MiB, t=2, p=1).
 * `@node-rs/argon2` defaults to argon2id and ships prebuilt binaries (no node-gyp on Windows).
 */
const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(plain: string): Promise<string> {
  return hash(plain, OPTS);
}

export async function verifyPassword(stored: string, plain: string): Promise<boolean> {
  try {
    return await verify(stored, plain);
  } catch {
    return false;
  }
}

/**
 * Verified against when the email is unknown, so "no such user" and "wrong password"
 * take the same time (no account enumeration by timing).
 */
let dummy: Promise<string> | null = null;
export async function burnPasswordCheck(plain: string): Promise<void> {
  dummy ??= hashPassword('nextwave-timing-equalizer');
  await verifyPassword(await dummy, plain);
}

/** Policy-driven strength rule (UI copy: "Use 8+ characters with a number."). */
export function passwordProblem(plain: string, minLength: number): string | null {
  if (plain.length < minLength || !/\d/.test(plain)) return `Use ${minLength}+ characters with a number.`;
  if (plain.length > 128) return 'Password is too long.';
  return null;
}
