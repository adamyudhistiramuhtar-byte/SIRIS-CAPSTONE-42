import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDestructiveMigrationTarget, type MigrationTestTarget } from './migration-guard.js';

const destructiveOptIn = process.env.SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS === 'true';
const repositoryRoot = resolve(__dirname, '../../..');
const migrationFiles = readdirSync(resolve(repositoryRoot, 'database/migrations'))
  .filter((name) => /^\d{3}_.+\.sql$/.test(name))
  .sort();

/** URL yang sama dengan search_path diarahkan ke schema tes; public tetap untuk ekstensi. */
function urlWithSearchPath(rawUrl: string, schema: string): string {
  const url = new URL(rawUrl);
  url.searchParams.set('options', `-c search_path=${schema},public`);
  return url.toString();
}

function runMigrate(databaseUrl: string) {
  const result = spawnSync(process.execPath, ['scripts/migrate.mjs'], {
    cwd: repositoryRoot,
    env: { PATH: process.env.PATH ?? '', DATABASE_MIGRATION_URL: databaseUrl },
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

describe.skipIf(!destructiveOptIn)('B1.2 scripts/migrate.mjs menolak migrasi yang isinya berubah (target tes terisolasi)', () => {
  let target: MigrationTestTarget;
  let schema: string;
  const client = new pg.Client({ connectionString: process.env.DATABASE_MIGRATION_URL });

  async function ledger() {
    const { rows } = await client.query<{ filename: string; content_hash: string | null; applied_at: Date }>(
      `SELECT filename, content_hash, applied_at FROM ${schema}.siris_schema_migrations ORDER BY filename`,
    );
    return rows;
  }

  async function tables() {
    const { rows } = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name`,
      [schema],
    );
    return rows.map((row) => row.table_name);
  }

  beforeAll(async () => {
    target = resolveDestructiveMigrationTarget(process.env);
    schema = `${target.schemaPrefix}_drift`;
    if (!/^siris_migtest_[a-z0-9_]+_drift$/.test(schema)) throw new Error('Nama schema tes tidak aman.');
    await client.connect();
    await client.query(`CREATE SCHEMA ${schema}`);
  });

  afterAll(async () => {
    if (schema) await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
    await client.end();
  });

  it('menerapkan seluruh migrasi, lalu menghentikan run berikutnya saat content_hash tercatat berbeda tanpa mengubah data', async () => {
    const url = urlWithSearchPath(target.url, schema);

    const first = runMigrate(url);
    expect(first.status, first.stderr).toBe(0);
    for (const name of migrationFiles) expect(first.stdout).toContain(`APPLIED ${name}`);
    const applied = await ledger();
    expect(applied.map((row) => row.filename)).toEqual(migrationFiles);
    expect(applied.every((row) => /^[0-9a-f]{64}$/.test(row.content_hash ?? ''))).toBe(true);

    const second = runMigrate(url);
    expect(second.status, second.stderr).toBe(0);
    expect(second.stdout).not.toContain('APPLIED');

    const tampered = migrationFiles[0];
    const fakeHash = '0'.repeat(64);
    await client.query(
      `UPDATE ${schema}.siris_schema_migrations SET content_hash = $2 WHERE filename = $1`,
      [tampered, fakeHash],
    );
    const ledgerBefore = await ledger();
    const tablesBefore = await tables();

    const drift = runMigrate(url);
    expect(drift.status).not.toBe(0);
    expect(drift.stderr).toContain(`Migration content drift detected (${tampered})`);
    expect(drift.stderr).toContain(`recorded=${fakeHash}`);
    expect(drift.stdout).not.toMatch(/APPLIED|HASH BACKFILL/);
    expect(`${drift.stdout}${drift.stderr}`).not.toContain(target.url);

    expect(await ledger()).toEqual(ledgerBefore);
    expect(await tables()).toEqual(tablesBefore);
  }, 180_000);
});
