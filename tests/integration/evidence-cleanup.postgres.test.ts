import { randomUUID } from 'node:crypto';
import { access, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import pg, { type Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { cleanupEvidence } from '../../apps/api/src/modules/evidence/evidence-cleanup.js';
import { PrivateEvidenceStorage } from '../../apps/api/src/modules/evidence/private-evidence-storage.js';
import { closeDbPool } from '../../apps/api/src/shared/db/pool.js';
import { resolveDestructiveMigrationTarget } from './database/migration-guard.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true' && Boolean(process.env.PRIVATE_STORAGE_ROOT);
const app = createApp();

async function cleanupPool() {
  // Each fixture is one storage namespace. Keep FK targets local so its DDL
  // cannot lock the runtime parents during another integration test.
  const runtimeUrl = process.env.DATABASE_URL;
  const target = resolveDestructiveMigrationTarget({ ...process.env, SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS: 'true' });
  if (!runtimeUrl) throw new Error('Cleanup test requires an explicit runtime URL');
  const db = new URL(runtimeUrl);
  if (db.host !== new URL(target.url).host || db.pathname !== new URL(target.url).pathname) {
    throw new Error('Cleanup fixture URLs must refer to the same disposable database');
  }
  const user = pg.escapeIdentifier(decodeURIComponent(db.username));
  const schema = pg.escapeIdentifier(`siris_cleanup_${randomUUID().replaceAll('-', '')}`);
  const owner = new pg.Client({ connectionString: target.url });
  await owner.connect();
  const pool = new pg.Pool({ connectionString: runtimeUrl, options: `-c search_path=${schema.slice(1, -1)},public` });
  async function close() {
    await pool.end();
    try {
      await owner.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await owner.end();
    }
  }
  try {
    await owner.query(`CREATE SCHEMA ${schema}`);
    await owner.query(`
      CREATE TABLE ${schema}.warehouse_refs (id uuid PRIMARY KEY);
      CREATE TABLE ${schema}.batch_refs (id uuid PRIMARY KEY);
      INSERT INTO ${schema}.warehouse_refs SELECT id FROM public.warehouses;
      INSERT INTO ${schema}.batch_refs SELECT id FROM public.import_batches;
      CREATE TABLE ${schema}.evidence_cleanup_claims (
        LIKE public.evidence_cleanup_claims INCLUDING ALL,
        FOREIGN KEY (warehouse_id) REFERENCES ${schema}.warehouse_refs(id),
        FOREIGN KEY (batch_id) REFERENCES ${schema}.batch_refs(id)
      )
    `);
    await owner.query(`GRANT USAGE ON SCHEMA ${schema} TO ${user}`);
    await owner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${schema}.evidence_cleanup_claims TO ${user}`);
    return { pool, close };
  } catch (cause) {
    await close();
    throw cause;
  }
}

describe.skipIf(!enabled)('SRS-88/89 cleanup objek evidence yatim', () => {
  it('hanya system worker menghapus yatim global yang berusia lebih dari 24 jam', async () => {
    const { pool, close } = await cleanupPool();
    const root = await mkdtemp(join(tmpdir(), 'siris-cleanup-test-'));
    const { pool: foreignPool, close: closeForeign } = await cleanupPool();
    const foreignKey = randomUUID();
    try {
      const foreignClaim = await foreignPool.query(
        `INSERT INTO evidence_cleanup_claims(object_key,warehouse_id,captured_identity)
         SELECT $1,id,'UNOBSERVED' FROM warehouses WHERE code='WH-01'`, [foreignKey],
      );
      expect(foreignClaim.rowCount).toBe(1);
      const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
      const orphanKey = randomUUID();
      const freshKey = randomUUID();
      const orphanPath = join(root, orphanKey);
      await writeFile(orphanPath, 'old');
      await utimes(orphanPath, old, old);
      await writeFile(join(root, freshKey), 'fresh');
      const storage = new PrivateEvidenceStorage(root, () => undefined);
      const correlationId = randomUUID();
      const scoped = await cleanupEvidence(pool, storage, { warehouseIds: [randomUUID()] });
      expect(scoped.removed_objects).toBe(0);
      expect((await cleanupEvidence(pool, storage, { correlationId })).removed_objects).toBe(1);
      await expect(access(orphanPath)).rejects.toThrow();
      await expect(access(join(root, freshKey))).resolves.toBeUndefined();
      expect((await cleanupEvidence(pool, storage, { correlationId })).removed_objects).toBe(0);
      const audit = await pool.query(
        "SELECT outcome,actor_id,actor_kind,warehouse_id FROM audit_events WHERE action='evidence.cleanup' AND correlation_id=$1", [correlationId],
      );
      expect(audit.rows).toEqual([{ outcome: 'SUCCESS', actor_id: null, actor_kind: 'SYSTEM', warehouse_id: null }]);
      expect((await foreignPool.query('SELECT removed_at FROM evidence_cleanup_claims WHERE object_key=$1', [foreignKey]))
        .rows).toEqual([{ removed_at: null }]);

      const login = await request(app).post('/api/v1/auth/login').set('Origin', env.ALLOWED_ORIGIN)
        .send({ username: process.env.SIRIS_UJI_WAREHOUSE_USERNAME, password: process.env.SIRIS_UJI_WAREHOUSE_PASSWORD });
      const cookie = (login.headers['set-cookie'] as unknown as string[]).map((item) => item.split(';')[0]).join('; ');
      const csrf = decodeURIComponent(cookie.match(/(?:^|;\s*)siris_csrf=([^;]+)/)?.[1] ?? '');
      const denied = await request(app).post('/api/v1/evidence/cleanup')
        .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
        .send({ confirmation: 'SALAH' });
      expect(denied.status).toBe(400);
    } finally {
      await Promise.all([close(), closeForeign()]);
      await rm(root, { recursive: true, force: true });
      await closeDbPool();
    }
  }, 30_000);

  it('melewati penghapusan ketika DB belum tersedia dan menyelesaikan klaim setelah storage acknowledgement hilang', async () => {
    const { pool, close } = await cleanupPool();
    const root = await mkdtemp(join(tmpdir(), 'siris-cleanup-recovery-'));
    try {
      const key = randomUUID();
      const path = join(root, key);
      const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
      await writeFile(path, 'retired');
      await utimes(path, old, old);
      const unavailable = { query: async () => { throw new Error('DATABASE_UNAVAILABLE'); } } as unknown as Pool;
      const normal = new PrivateEvidenceStorage(root, () => undefined);
      await expect(cleanupEvidence(unavailable, normal)).rejects.toThrow('DATABASE_UNAVAILABLE');
      await expect(access(path)).resolves.toBeUndefined();
      const interrupted = new class extends PrivateEvidenceStorage {
        override async removeClaimed(key: string, identity: string) {
          await super.removeClaimed(key, identity);
          throw new Error('ACKNOWLEDGMENT_LOST');
        }
      }(root, () => undefined);
      const correlationId = randomUUID();
      await cleanupEvidence(pool, interrupted, { correlationId });
      await expect(access(path)).rejects.toThrow();
      expect((await pool.query("SELECT removed_at FROM evidence_cleanup_claims WHERE object_key=$1", [key])).rows[0].removed_at).toBeNull();
      await cleanupEvidence(pool, normal, { correlationId });
      await cleanupEvidence(pool, normal, { correlationId });
      expect((await pool.query("SELECT removed_at FROM evidence_cleanup_claims WHERE object_key=$1", [key])).rows[0].removed_at).not.toBeNull();
      expect((await pool.query("SELECT id FROM audit_events WHERE correlation_id=$1 AND action='evidence.cleanup'", [correlationId])).rows).toHaveLength(1);
    } finally {
      await close();
      await rm(root, { recursive: true, force: true });
    }
  });

});
