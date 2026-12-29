import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function readMigrations(directory) {
  const files = (await readdir(directory)).filter((name) => /^\d{3}_.+\.sql$/.test(name)).sort();
  return Promise.all(files.map(async (filename) => ({
    filename,
    sql: await readFile(join(directory, filename), 'utf8'),
  })));
}

const ujiV2Files = [
  '025_phase01_account_access.sql',
  '026_phase01_corrections_cases.sql',
  '027_phase01_outbox_inbox_analytics.sql',
  '028_phase02_import_workflow.sql',
  '029_phase01_v2_management_bootstrap.sql',
  '030_phase01_v2_business_workflows.sql',
  '031_phase02_v2_correction_effects.sql',
  '032_phase03_inbound_observations.sql',
  '033_phase04_inventory_cases.sql',
  '034_phase04_private_evidence_targets.sql',
  '035_phase05_supplier_workflow.sql',
  '036_phase06_notifications_audit.sql',
  '037_phase07_analytics_reports.sql',
  '038_phase09r_workflow_evidence.sql',
  '039_phase09r2_management_oversight_governance.sql',
];

export function isDisposableMigrationDatabase(database) {
  return /^siris_(?:ci|test_[a-z0-9][a-z0-9_]*|phase10_test_[a-z0-9][a-z0-9_]*|phase9_fresh_[a-z0-9][a-z0-9_]*)$/i.test(database)
    && !/(uji|staging|stage|production|prod|shared|actual|live|backup|main|master|develop)/i.test(database);
}

export function requireUjiV2MigrationTarget(connectionString, nodeEnv) {
  let target;
  let database;
  try {
    target = new URL(connectionString);
    database = decodeURIComponent(target.pathname.slice(1));
  } catch {
    throw new Error('DATABASE_MIGRATION_URL untuk registry v2.0 tidak valid.');
  }
  if (nodeEnv !== 'test' || !['postgres:', 'postgresql:'].includes(target.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) || !target.port ||
      Number(target.port) === 0 || target.search || target.hash || !isDisposableMigrationDatabase(database)) {
    throw new Error('Registry v2.0 memerlukan URL PostgreSQL loopback dengan port eksplisit, database tes disposable dan NODE_ENV=test.');
  }
  return database;
}

export async function readUjiV2Migrations(directory) {
  const canonical = await readMigrations(directory);
  const registered = await Promise.all(ujiV2Files.map(async (filename) => ({
    filename,
    sql: await readFile(join(directory, 'proposed', filename), 'utf8'),
  })));
  return [...canonical, ...registered];
}

export async function withMigrationLock(client, work) {
  const lock = "hashtext('siris-schema-migrations')";
  await client.query(`SELECT pg_advisory_lock(${lock})`);
  try {
    return await work();
  } finally {
    await client.query(`SELECT pg_advisory_unlock(${lock})`);
  }
}

// A dedicated connection keeps the lock through journal initialization and every commit.
export async function runMigrations(client, migrations, log = console.log, runtimeRole) {
  await withMigrationLock(client, async () => {
    await client.query('BEGIN');
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS siris_schema_migrations (
        filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
      await client.query('ALTER TABLE siris_schema_migrations ADD COLUMN IF NOT EXISTS content_hash TEXT');
      if (runtimeRole) {
        const { rows: [statement] } = await client.query(
          "SELECT format('REVOKE ALL ON TABLE public.siris_schema_migrations FROM %I', $1::text) AS sql",
          [runtimeRole],
        );
        await client.query(statement.sql);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    for (const { filename, sql } of migrations) {
      const contentHash = createHash('sha256').update(sql).digest('hex');
      const existing = await client.query(
        'SELECT content_hash FROM siris_schema_migrations WHERE filename = $1', [filename],
      );
      if (existing.rowCount) {
        const recorded = existing.rows[0].content_hash;
        if (recorded && recorded !== contentHash) {
          throw new Error(`Migration content drift detected (${filename}); recorded=${recorded} actual=${contentHash}.`);
        }
        if (!recorded) {
          await client.query(
            'UPDATE siris_schema_migrations SET content_hash = $2 WHERE filename = $1',
            [filename, contentHash],
          );
          log(`HASH BACKFILL ${filename}`);
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO siris_schema_migrations(filename, content_hash) VALUES ($1, $2)',
          [filename, contentHash],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration failed (${filename}); success was not confirmed.`, { cause: error });
      }
      log(`APPLIED ${filename}`);
    }
  });
}

export async function readStagingMigrationPlan(client, migrations) {
  const { rows: [schema] } = await client.query(`
    SELECT to_regclass('public.siris_schema_migrations') IS NOT NULL AS has_journal,
           EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public') AS has_tables
  `);
  if (!schema.has_journal) {
    if (schema.has_tables) throw new Error('Database staging berisi tabel tanpa jurnal migrasi.');
    return migrations;
  }

  const { rows: applied } = await client.query(`
    SELECT filename, content_hash
    FROM public.siris_schema_migrations ORDER BY applied_at, filename
  `);
  for (const [index, migration] of applied.entries()) {
    const expected = migrations[index];
    if (migration.filename !== expected?.filename
      || migration.content_hash !== createHash('sha256').update(expected.sql).digest('hex')) {
      throw new Error('Urutan atau checksum jurnal staging berbeda dari registry.');
    }
  }
  return migrations.slice(applied.length);
}
