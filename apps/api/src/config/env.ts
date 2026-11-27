import { z } from 'zod';

/**
 * Environment is validated once at boot; the app refuses to start with a bad config
 * instead of failing later at the first request that needs a value.
 */
const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().default(3000),
  WEB_ORIGIN: z.string().url(),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  OTP_PEPPER: z.string().min(32),
  COOKIE_SECURE: bool.default('false'),
  S3_ENDPOINT: z.string().url(),
  S3_PUBLIC_ENDPOINT: z.string().url(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(3),
  S3_FORCE_PATH_STYLE: bool.default('true'),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int(),
  SMTP_SECURE: bool.default('false'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  MAIL_FROM: z.string().min(3),
  LIVEKIT_URL: z.string().min(1),
  LIVEKIT_HTTP_URL: z.string().url(),
  LIVEKIT_API_KEY: z.string().min(1),
  // LiveKit ≥ 1.10 refuses to start with a shorter secret; fail here with a clear message instead.
  LIVEKIT_API_SECRET: z.string().min(32, 'must be at least 32 characters (LiveKit requirement)'),
  VAPID_PUBLIC_KEY: z.string().optional().default(''),
  VAPID_PRIVATE_KEY: z.string().optional().default(''),
  VAPID_SUBJECT: z.string().default('mailto:admin@gehu.ac.in'),
  // Ops (M10)
  /** "Open Grafana" on Admin › System; hidden when empty. */
  GRAFANA_URL: z.union([z.literal(''), z.string().url()]).default(''),
  /** When set, GET /metrics requires `Authorization: Bearer <token>` (Nginx also keeps it internal). */
  METRICS_TOKEN: z.string().optional().default(''),
  /** Bucket for nightly database dumps (same S3 credentials). Point it at off-site storage in production. */
  BACKUP_S3_BUCKET: z.string().min(3).default('nextwave-backups'),
  /** Dev only: run pg_dump / pg_restore inside this container (`docker exec`) when the host has no PostgreSQL client. */
  PG_TOOLS_DOCKER: z.string().regex(/^[\w.-]*$/).optional().default(''),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    for (const key of ['JWT_ACCESS_SECRET', 'OTP_PEPPER'] as const) {
      if (env[key].startsWith('change-me')) throw new Error(`${key} must be set to a real secret in production`);
    }
    if (!env.COOKIE_SECURE) throw new Error('COOKIE_SECURE must be true in production');
  }
  return env;
}
