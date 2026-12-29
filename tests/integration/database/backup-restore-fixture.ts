import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import pg from 'pg';
import { expect } from 'vitest';
import { env } from '../../../apps/api/src/config/env.js';
import { PrivateEvidenceStorage } from '../../../apps/api/src/modules/evidence/private-evidence-storage.js';
import { closeDbPool } from '../../../apps/api/src/shared/db/pool.js';

const execFile = promisify(execFileCallback);

const canonicalTables = [
  'import_batches', 'staging_rows', 'import_preview_revisions', 'inbound_references',
  'commitment_events', 'receiving_events', 'reconciliation_runs', 'reconciliation_lines',
  'evidence', 'evidence_upload_jobs', 'audit_events', 'audit_event_batches', 'idempotency_records',
];
const workflowTables = [
  'account_permission_grants', 'audit_events', 'audit_event_batches', 'case_actions',
  'case_action_evidence', 'correction_requests', 'correction_revisions', 'correction_recompute_jobs',
  'evidence', 'evidence_upload_jobs', 'idempotency_records', 'notification_inbox', 'reconciliation_assessment_revisions',
  'reconciliation_lines', 'reconciliation_runs', 'recommendation_action_evidence', 'recommendation_actions',
  'resolution_cases', 'workflow_evidence_links', 'workflow_outbox',
];

export async function verifyBackupRestore(
  checkApi: () => Promise<unknown>,
  checkReplay: () => Promise<void>,
  profile: 'canonical' | 'v2' = 'canonical',
) {
  const monitoredTables = profile === 'v2' ? workflowTables : canonicalTables;
  const source = new URL(process.env.DATABASE_MIGRATION_URL ?? '');
  const target = new URL(process.env.SIRIS_RESTORE_DATABASE_URL ?? '');
  const runtime = new URL(env.DATABASE_URL);
  if (source.protocol !== 'postgresql:' || source.hostname !== '127.0.0.1' || !source.port ||
      target.protocol !== source.protocol || runtime.protocol !== source.protocol ||
      source.host !== target.host || source.host !== runtime.host ||
      source.pathname !== '/siris_ci' || source.pathname !== runtime.pathname ||
      !/^\/siris_test_restore_[a-z0-9]+$/.test(target.pathname) ||
      source.search || target.search || runtime.search) {
    throw new Error('Backup/restore fixture requires two different disposable databases on the same loopback cluster.');
  }
  const backupRoot = await mkdtemp(join(tmpdir(), 'siris-uji-backup-'));
  const restoreRoot = join(backupRoot, 'restored-evidence');
  const backupStorage = new PrivateEvidenceStorage(join(backupRoot, 'backup-evidence'), () => {});
  const restoreStorage = new PrivateEvidenceStorage(restoreRoot, () => {});
  const sourceStorage = new PrivateEvidenceStorage(env.PRIVATE_STORAGE_ROOT, () => {});
  const sourceDb = new pg.Client({ connectionString: source.href });
  const targetDb = new pg.Client({ connectionString: target.href });
  const originalRuntimeUrl = env.DATABASE_URL;
  const originalStorageRoot = env.PRIVATE_STORAGE_ROOT;
  const configuration = { timeout: 30_000, maxBuffer: 1024 * 1024 };
  const postgresEnv = (url: URL) => ({
    ...process.env,
    PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1),
  });
  const counts = async (db: pg.Client) => (await db.query(
    monitoredTables.map((name) => `SELECT '${name}' AS name, count(*)::int AS count FROM ${name}`).join(' UNION ALL ') +
    ' ORDER BY name',
  )).rows;
  const integrity = async (db: pg.Client) => (await db.query(
    `SELECT conrelid::regclass::text AS relation, conname, pg_get_constraintdef(c.oid) AS definition, convalidated
     FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
     WHERE n.nspname='public' AND contype IN ('p','f') ORDER BY relation,conname`,
  )).rows;
  try {
    await sourceDb.connect();
    await targetDb.connect();
    expect((await targetDb.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows).toEqual([]);
    const baseline = await checkApi();
    const before = await counts(sourceDb);
    expect(before.every(({ count }) => count > 0)).toBe(true);
    const constraints = await integrity(sourceDb);
    const associationRows = 'SELECT event_id,batch_id FROM audit_event_batches ORDER BY event_id,batch_id';
    const associations = (await sourceDb.query(associationRows)).rows;
    expect(associations.length).toBeGreaterThanOrEqual(2);
    expect(constraints.length).toBeGreaterThan(monitoredTables.length);
    const { rows: manifest } = await sourceDb.query<{ key: string; sha256: string; size: number }>(
      `SELECT private_storage_key AS key, file_hash AS sha256, size_bytes::int AS size
       FROM evidence WHERE storage_state='READY' ORDER BY key`,
    );
    expect(manifest.length).toBeGreaterThan(0);
    expect((await sourceDb.query(
      "SELECT id FROM evidence_upload_jobs WHERE state IN ('UPLOADING','PENDING_FINALIZE')",
    )).rows).toEqual([]);
    const dump = join(backupRoot, 'uji.dump');
    await execFile('pg_dump', ['--format=custom', '--file', dump], {
      ...configuration, env: postgresEnv(source),
    });
    for (const object of manifest) {
      const bytes = await sourceStorage.read(object);
      expect(await backupStorage.write(Readable.from([bytes]), object.key)).toEqual(object);
    }
    const manifestPath = join(backupRoot, 'evidence.json');
    await writeFile(manifestPath, JSON.stringify(manifest), { mode: 0o600 });
    await execFile('pg_restore', ['--exit-on-error', '--single-transaction', '--dbname', target.pathname.slice(1), dump], {
      ...configuration, env: postgresEnv(target),
    });
    for (const object of JSON.parse(await readFile(manifestPath, 'utf8')) as typeof manifest) {
      const bytes = await backupStorage.read(object);
      expect(await restoreStorage.write(Readable.from([bytes]), object.key)).toEqual(object);
      expect(await restoreStorage.read(object)).toEqual(bytes);
    }
    expect(await counts(targetDb)).toEqual(before);
    expect(await integrity(targetDb)).toEqual(constraints);
    expect((await targetDb.query(associationRows)).rows).toEqual(associations);
    runtime.pathname = target.pathname;
    await closeDbPool();
    env.DATABASE_URL = runtime.href;
    env.PRIVATE_STORAGE_ROOT = restoreRoot;
    expect(await checkApi()).toEqual(baseline);
    await checkReplay();
    console.info(`UJI_RESTORE_VERIFIED ${JSON.stringify({ profile, counts: before, pk_fk: constraints.length, verified_files: manifest.length })}`);
  } finally {
    await closeDbPool();
    env.DATABASE_URL = originalRuntimeUrl;
    env.PRIVATE_STORAGE_ROOT = originalStorageRoot;
    await Promise.allSettled([sourceDb.end(), targetDb.end()]);
    await rm(backupRoot, { recursive: true, force: true });
  }
}
