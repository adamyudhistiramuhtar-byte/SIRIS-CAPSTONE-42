import { isDisposableMigrationDatabase } from '../../../scripts/migration-runner.mjs';

export type MigrationGuardErrorCode =
  | 'DESTRUCTIVE_TEST_OPT_IN_REQUIRED'
  | 'DATABASE_MIGRATION_URL_REQUIRED'
  | 'INVALID_MIGRATION_URL'
  | 'UNSAFE_MIGRATION_HOST'
  | 'MIGRATION_PORT_REQUIRED'
  | 'INVALID_MIGRATION_PORT'
  | 'INVALID_MIGRATION_DATABASE'
  | 'UNSAFE_MIGRATION_DATABASE';

export class MigrationGuardError extends Error {
  public readonly code: MigrationGuardErrorCode;

  constructor(code: MigrationGuardErrorCode, message: string) {
    super(message);
    this.name = 'MigrationGuardError';
    this.code = code;
  }
}

export interface MigrationTestTarget {
  url: string;
  host: string;
  port: number;
  database: string;
  schemaPrefix: string;
}

const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const RUN_ID = /^[a-zA-Z0-9_-]{1,64}$/;

function sanitizeRunId(value: string | undefined): string {
  return value && RUN_ID.test(value) ? value.replace(/[^a-zA-Z0-9_]/g, '_') : '';
}

export function resolveDestructiveMigrationTarget(
  env: NodeJS.ProcessEnv,
  options: { runId?: string; pid?: number } = {},
): MigrationTestTarget {
  if (env.SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS !== 'true') {
    throw new MigrationGuardError(
      'DESTRUCTIVE_TEST_OPT_IN_REQUIRED',
      'Tes migrasi destruktif memerlukan SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS=true; tidak diaktifkan dari .env.',
    );
  }

  const rawUrl = env.DATABASE_MIGRATION_URL;
  if (!rawUrl) {
    throw new MigrationGuardError(
      'DATABASE_MIGRATION_URL_REQUIRED',
      'DATABASE_MIGRATION_URL wajib diberikan secara eksplisit oleh runner tes.',
    );
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new MigrationGuardError('INVALID_MIGRATION_URL', 'DATABASE_MIGRATION_URL bukan URL yang valid.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new MigrationGuardError('INVALID_MIGRATION_URL', 'DATABASE_MIGRATION_URL harus memakai skema postgres/postgresql.');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    throw new MigrationGuardError(
      'UNSAFE_MIGRATION_HOST',
      `Host ${host} bukan loopback yang diizinkan untuk tes migrasi destruktif.`,
    );
  }

  if (!url.port) {
    throw new MigrationGuardError('MIGRATION_PORT_REQUIRED', 'DATABASE_MIGRATION_URL wajib mencantumkan port secara eksplisit.');
  }
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new MigrationGuardError('INVALID_MIGRATION_PORT', 'Port DATABASE_MIGRATION_URL tidak valid.');
  }

  let database: string;
  try {
    database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  } catch {
    throw new MigrationGuardError('INVALID_MIGRATION_DATABASE', 'Nama database tidak dapat didekode.');
  }
  if (!/^[a-zA-Z0-9_]+$/.test(database) || url.pathname.split('/').filter(Boolean).length !== 1) {
    throw new MigrationGuardError('INVALID_MIGRATION_DATABASE', 'Nama database tidak valid.');
  }
  if (!isDisposableMigrationDatabase(database)) {
    throw new MigrationGuardError(
      'UNSAFE_MIGRATION_DATABASE',
      `Database ${database} bukan target tes terisolasi; shared/UJI/staging/production ditolak.`,
    );
  }

  const pid = options.pid ?? process.pid;
  const runId = sanitizeRunId(options.runId ?? env.SIRIS_MIGRATION_TEST_RUN_ID) || `${Date.now()}-${pid}`;
  const schemaPrefix = `siris_migtest_${sanitizeRunId(runId)}${runId === sanitizeRunId(runId) ? '' : '_run'}_${pid}`
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .toLowerCase();

  return { url: rawUrl, host, port, database, schemaPrefix };
}
