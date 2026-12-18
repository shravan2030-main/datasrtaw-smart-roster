import { z } from 'zod';
import dotenv from 'dotenv';

const DEV_ACCESS_SECRET = 'dev-access-secret-key-min-16-chars-only-for-local';
const DEV_REFRESH_SECRET = 'dev-refresh-secret-key-min-16-chars-only-for-local';

const INSECURE_PLACEHOLDER_SECRETS = new Set([
  DEV_ACCESS_SECRET,
  DEV_REFRESH_SECRET,
  'change-this-access-secret-to-a-long-random-string-in-prod',
  'change-this-refresh-secret-to-a-long-random-string-in-prod',
  'secret',
  'changeme',
]);

const RawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().default('postgresql://postgres:postgres@localhost:5432/datastraw_roster'),
  PG_SSL: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  PG_CA_CERT_PATH: z.string().trim().optional(),
  PG_CA_CERT: z.string().optional(),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_REFRESH_SECRET: z.string().optional(),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  ALLOW_PUBLISH_WITH_OPEN_CONFLICTS: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
});

export type AppEnv = Omit<
  z.infer<typeof RawEnvSchema>,
  'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET' | 'COOKIE_SECURE'
> & {
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  COOKIE_SECURE: boolean;
};

function shannonEntropyBits(secret: string): number {
  const counts = new Map<string, number>();
  for (const ch of secret) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let perChar = 0;
  for (const count of counts.values()) {
    const p = count / secret.length;
    perChar -= p * Math.log2(p);
  }
  return perChar * secret.length;
}

function hasSequentialPattern(secret: string): boolean {
  const lower = secret.toLowerCase();
  const sequences = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl'];
  return sequences.some((seq) => {
    for (let i = 0; i <= seq.length - 6; i++) {
      if (lower.includes(seq.slice(i, i + 6))) return true;
    }
    return false;
  });
}

function isWeakSecret(secret: string): boolean {
  if (INSECURE_PLACEHOLDER_SECRETS.has(secret)) return true;
  if (secret.length < 32) return true;
  if (new Set(secret).size < 12) return true;
  if (hasSequentialPattern(secret)) return true;
  if (shannonEntropyBits(secret) < 128) return true;
  return false;
}

export function loadEnv(rawInput?: Record<string, string | undefined>): AppEnv {
  if (!rawInput) {
    dotenv.config();
  }
  const parsed = RawEnvSchema.parse(rawInput ?? process.env);
  const isProd = parsed.NODE_ENV === 'production';

  if (isProd) {
    if (
      parsed.CORS_ORIGIN.split(',')
        .map((s) => s.trim())
        .includes('*')
    ) {
      throw new Error('Startup aborted: wildcard CORS_ORIGIN=* is prohibited with credentials in production');
    }
    if (!parsed.JWT_ACCESS_SECRET || isWeakSecret(parsed.JWT_ACCESS_SECRET)) {
      throw new Error(
        'Startup aborted: JWT_ACCESS_SECRET must be explicitly set to a strong >= 32-char secret in production',
      );
    }
    if (!parsed.JWT_REFRESH_SECRET || isWeakSecret(parsed.JWT_REFRESH_SECRET)) {
      throw new Error(
        'Startup aborted: JWT_REFRESH_SECRET must be explicitly set to a strong >= 32-char secret in production',
      );
    }
    if (parsed.JWT_ACCESS_SECRET === parsed.JWT_REFRESH_SECRET) {
      throw new Error(
        'Startup aborted: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production',
      );
    }
    if (!parsed.PG_SSL) {
      throw new Error(
        'Startup aborted: PG_SSL=true with verified TLS is required in production',
      );
    }
    if (parsed.COOKIE_SECURE === false) {
      throw new Error(
        'Startup aborted: COOKIE_SECURE cannot be disabled in production',
      );
    }
    return {
      ...parsed,
      JWT_ACCESS_SECRET: parsed.JWT_ACCESS_SECRET,
      JWT_REFRESH_SECRET: parsed.JWT_REFRESH_SECRET,
      COOKIE_SECURE: true,
    };
  }

  const accessSecret = parsed.JWT_ACCESS_SECRET ?? DEV_ACCESS_SECRET;
  const refreshSecret = parsed.JWT_REFRESH_SECRET ?? DEV_REFRESH_SECRET;
  if (accessSecret.length < 16 || refreshSecret.length < 16) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be at least 16 characters');
  }

  return {
    ...parsed,
    JWT_ACCESS_SECRET: accessSecret,
    JWT_REFRESH_SECRET: refreshSecret,
    COOKIE_SECURE: parsed.COOKIE_SECURE ?? false,
  };
}
