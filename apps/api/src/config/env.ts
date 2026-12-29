import { config } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

export function findRepositoryRoot(startDirectory: string): string {
  let directory = startDirectory;
  while (true) {
    try {
      const packageJson = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8')) as {
        workspaces?: unknown;
      };
      if (Array.isArray(packageJson.workspaces)) return directory;
    } catch {
      // Terus telusuri parent; package di atas workspace tidak selalu tersedia.
    }

    const parent = dirname(directory);
    if (parent === directory) return startDirectory;
    directory = parent;
  }
}

// Cari root dari modul, agar dev (src) dan build (dist) menemukan .env root
// meskipun npm menjalankan workspace dengan current working directory apps/api.
const repositoryRoot = findRepositoryRoot(dirname(fileURLToPath(import.meta.url)));
config({ path: process.env.DOTENV_CONFIG_PATH || resolve(repositoryRoot, '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SIRIS_DEPLOYMENT_ENV: z.enum(['staging']).optional(),
  SIRIS_STAGING_DATABASE: z.string().optional(),
  PORT: z
    .string()
    .regex(/^\d{1,5}$/, 'PORT harus berupa bilangan bulat.')
    .transform(Number)
    .pipe(z.number().int().min(1).max(65535))
    .prefault('3001'),
  DATABASE_URL: z.string().optional().default(''),
  SIRIS_UJI_AUTH_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  SIRIS_UJI_WORKFLOW_DELIVERY_ENABLED: z.enum(['true','false']).default('false').transform((value) => value === 'true'),
  SIRIS_SESSION_COOKIE_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === undefined ? undefined : value === 'true'),
  SIRIS_SESSION_TTL_HOURS: z
    .string()
    .default('8')
    .transform((value) => Number(value))
    .pipe(z.number().int().min(1).max(24)),
  // Zero disables the corresponding UJI import operation. Values are explicit
  // operational safeguards; DOC-08 import limits/expiry remain PROPOSED.
  SIRIS_UJI_IMPORT_MAX_BYTES: z.string().default('0').transform(Number).pipe(z.number().int().min(0).max(100_000_000)),
  SIRIS_UJI_PREVIEW_TTL_SECONDS: z.string().default('0').transform(Number).pipe(z.number().int().min(0).max(86_400)),
  // Direktori absolut penyimpanan privat (evidence UJI). Kosong menonaktifkan mutasi evidence.
  PRIVATE_STORAGE_ROOT: z.string().default(''),
  ALLOWED_ORIGIN: z.string().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  APP_TIMEZONE: z.string().default('Asia/Jakarta'),
  API_PREFIX: z.string().default('/api/v1'),
});

export type Env = z.infer<typeof envSchema>;

function validateStaging(env: Env): void {
  if (env.NODE_ENV !== 'production' || env.SIRIS_SESSION_COOKIE_SECURE !== true) {
    throw new Error('Staging UJI memerlukan NODE_ENV=production dan SIRIS_SESSION_COOKIE_SECURE=true.');
  }

  const origins = env.ALLOWED_ORIGIN.split(',').map((value) => value.trim());
  if (origins.some((value) => !value.startsWith('https://') || URL.parse(value)?.origin !== value)) {
    throw new Error('ALLOWED_ORIGIN staging harus berisi origin HTTPS.');
  }

  const db = URL.parse(env.DATABASE_URL);
  const name = env.SIRIS_STAGING_DATABASE ?? '';
  if (!db || !['postgresql:', 'postgres:'].includes(db.protocol)
    || !['127.0.0.1', '[::1]'].includes(db.hostname) || !db.port || db.port === '0'
    || !db.username || !db.password || db.search || db.hash
    || !/^siris_staging_uji(?:_[a-z0-9]{1,32})?$/.test(name) || db.pathname !== `/${name}`) {
    throw new Error('DATABASE_URL staging harus menunjuk database UJI staging terdaftar pada PostgreSQL loopback.');
  }
}

export function loadEnv(override?: Record<string, string | undefined>): Env {
  const source = override || process.env;
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const errorDetails = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Environment validation failed:\n${errorDetails}`);
  }

  const parsed = result.data;
  if (parsed.SIRIS_DEPLOYMENT_ENV === 'staging') {
    validateStaging(parsed);
  } else if (parsed.NODE_ENV === 'production' && parsed.SIRIS_UJI_AUTH_ENABLED) {
    throw new Error('Autentikasi akun UJI tidak boleh diaktifkan pada production.');
  }
  if (
    parsed.ALLOWED_ORIGIN.split(',')
      .map((origin) => origin.trim())
      .some((origin) => origin === '*')
  ) {
    throw new Error('ALLOWED_ORIGIN tidak boleh wildcard saat credential cookie digunakan.');
  }
  return parsed;
}

export const env = loadEnv();
export const allowsUjiAuthentication = env.NODE_ENV !== 'production' || env.SIRIS_DEPLOYMENT_ENV === 'staging';
