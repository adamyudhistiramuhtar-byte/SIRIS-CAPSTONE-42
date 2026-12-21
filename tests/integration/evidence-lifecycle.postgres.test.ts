import { randomUUID } from 'node:crypto';
import { access, mkdtemp, readFile, readdir, rm, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express, { type RequestHandler } from 'express';
import type { Pool, PoolClient } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthActor } from '../../apps/api/src/auth/auth.types.js';
import { correlationIdMiddleware } from '../../apps/api/src/middleware/correlation-id.js';
import { errorHandler } from '../../apps/api/src/middleware/error-handler.js';
import { cleanupEvidence } from '../../apps/api/src/modules/evidence/evidence-cleanup.js';
import { processEvidenceJob, submitEvidence, type UploadEvidenceInput } from '../../apps/api/src/modules/evidence/evidence-jobs.js';
import { createEvidenceRouter } from '../../apps/api/src/modules/evidence/evidence.routes.js';
import { PrivateEvidenceStorage, type StoredEvidence } from '../../apps/api/src/modules/evidence/private-evidence-storage.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';
import { withTransaction } from '../../apps/api/src/shared/db/transaction.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const file = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const roots: string[] = [];

class FaultStorage extends PrivateEvidenceStorage {
  beforeFinalize?: () => void | Promise<void>;
  afterPublish?: () => void | Promise<void>;
  afterStage?: (key: string) => void | Promise<void>;
  failWrite = false;
  override async write(content: AsyncIterable<Uint8Array>, key?: string) {
    if (this.failWrite) throw new Error('EVIDENCE_STORAGE_FAILED');
    const staged = await super.write(content, key);
    await this.afterStage?.(staged.key);
    return staged;
  }

  override async finalize(staged: StoredEvidence, finalKey: string) {
    await this.beforeFinalize?.();
    await super.finalize(staged, finalKey);
    await this.afterPublish?.();
  }
}

/** Issue real SQL and inject a lost response immediately before or after the acceptance COMMIT. */
function faultAcceptance(pool: Pool, boundary: 'BEFORE' | 'AFTER') {
  let armed = true;
  return {
    query: pool.query.bind(pool),
    connect: async () => {
      const client = await pool.connect();
      const query = client.query.bind(client);
      let acceptance = false;
      return {
        release: client.release.bind(client),
        query: async (sql: string, args?: unknown[]) => {
          if (sql.includes('INSERT INTO evidence(')) acceptance = true;
          if (armed && acceptance && sql === 'COMMIT') {
            armed = false;
            if (boundary === 'AFTER') await query(sql, args);
            throw Object.assign(new Error('Simulated interrupted connection'), { code: 'ECONNRESET' });
          }
          return query(sql, args);
        },
      } as unknown as PoolClient;
    },
  } as unknown as Pool;
}

async function fixture() {
  const pool = getDbPool();
  const root = await mkdtemp(join(tmpdir(), 'siris-lifecycle-test-'));
  roots.push(root);
  const storage = new FaultStorage(root, () => undefined);
  const tag = randomUUID().slice(0, 8);
  const { rows: [created] } = await withTransaction(pool, 'READ COMMITTED', async (client) => {
    const { rows: [user] } = await client.query<{ id: string }>('SELECT id::text FROM users WHERE username=$1',
      [process.env.SIRIS_UJI_WAREHOUSE_USERNAME]);
    const { rows: [warehouse] } = await client.query<{ id: string }>(
      'INSERT INTO warehouses(code,name) VALUES($1,$1) RETURNING id::text', ['EVIDENCE-' + tag],
    );
    await client.query('INSERT INTO user_warehouses(user_id,warehouse_id) VALUES($1,$2)', [user.id, warehouse.id]);
    const { rows: [cutoff] } = await client.query<{ id: string }>(
      "INSERT INTO cutoff_contexts(warehouse_id,cutoff_date,cutoff_time,mode,status) VALUES($1,'2026-12-12','08:00','UJI','SIMULATED') RETURNING id::text",
      [warehouse.id],
    );
    const { rows: [batch] } = await client.query<{ id: string }>(
      `INSERT INTO import_batches(warehouse_id,kind,mode,status,file_name,file_size_bytes,row_count,created_by,cutoff_id)
       VALUES($1,'STOCK','UJI','STAGED','evidence-fixture.csv',16,1,$2,$3) RETURNING id::text`,
      [warehouse.id, user.id, cutoff.id],
    );
    const { rows: [source] } = await client.query<{ id: string }>(
      "INSERT INTO staging_rows(batch_id,row_number,raw_payload,validation_status) VALUES($1,1,'{}','VALID') RETURNING id::text", [batch.id],
    );
    const { rows: [snapshot] } = await client.query<{ id: string }>(
      "INSERT INTO stock_snapshots(batch_id,cutoff_id) VALUES($1,$2) RETURNING id::text", [batch.id, cutoff.id],
    );
    const { rows: [line] } = await client.query<{ id: string }>(
      `INSERT INTO stock_lines(snapshot_id,material_id,uom,system_quantity,source_row_id)
       SELECT $1,id,'KG',10,$2 FROM materials WHERE mode='UJI' AND code='UJI-MAT-01' RETURNING id::text`,
      [snapshot.id, source.id],
    );
    await client.query("UPDATE import_batches SET status='COMMITTED' WHERE id=$1", [batch.id]);
    return { rows: [{ user, warehouse, batch, line }] };
  });
  const actor: AuthActor = { accountId: created.user.id, username: 'WAREHOUSE', displayName: 'Test Warehouse',
    role: 'WAREHOUSE', warehouses: [{ id: created.warehouse.id, code: 'EVIDENCE-' + tag, name: 'Test' }] };
  const input: UploadEvidenceInput = { actor, stockLineId: created.line.id, bytes: file,
    idempotencyKey: randomUUID(), correlationId: randomUUID(), fileName: 'siris.png', mime: 'image/png' };
  const app = express();
  const authenticate: RequestHandler = (req, _res, next) => {
    const assigned = req.get('x-test-scope') === 'outside' ? [] : actor.warehouses;
    const role = req.get('x-test-scope') === 'purchasing' ? 'PURCHASING' : 'WAREHOUSE';
    req.authContext = { sessionId: 'test', csrfHash: 'test', expiresAt: new Date(Date.now() + 60_000),
      actor: { ...actor, role, warehouses: assigned } };
    next();
  };
  app.use(correlationIdMiddleware);
  app.use(createEvidenceRouter({ authenticate, csrf: (_req, _res, next) => next(), storage, getPool: () => pool }));
  app.use(errorHandler);
  const post = (idempotencyKey = input.idempotencyKey, mime = 'image/png') => request(app).post('/evidence')
    .set('Idempotency-Key', idempotencyKey).field('stock_line_id', input.stockLineId)
    .attach('file', file, { filename: 'siris.png', contentType: mime });
  const content = (id: string) => request(app).get('/evidence/' + id + '/content');
  const job = async () => (await pool.query<{ id: string; staging_key: string; state: string }>(
    'SELECT id::text,staging_key::text,state FROM evidence_upload_jobs WHERE actor_id=$1 AND idempotency_key=$2',
    [actor.accountId, input.idempotencyKey],
  )).rows[0];
  const expire = (id: string) => pool.query(
    "UPDATE evidence_upload_jobs SET lease_until=CASE WHEN lease_token IS NULL THEN NULL ELSE clock_timestamp()-interval '1 second' END, runnable_at=clock_timestamp()-interval '1 second' WHERE id=$1",
    [id],
  );
  const audit = async (id: string) => (await pool.query<{ success: number; pending: number }>(
    `SELECT count(*) FILTER (WHERE outcome='SUCCESS' AND action='evidence.create')::int AS success,
            count(*) FILTER (WHERE outcome='PENDING' AND action='evidence.accept')::int AS pending
     FROM audit_events WHERE evidence_id=$1`, [id],
  )).rows[0];
  return { pool, storage, app, root, input, post, content, job, expire, audit, created };
}

describe.skipIf(!enabled)('evidence durable dengan PostgreSQL dan penyimpanan privat nyata', () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });
  afterAll(closeDbPool);

  it('memulihkan metadata yang rollback setelah penyimpanan tanpa menghapus staging', async () => {
    const ctx = await fixture();
    await expect(submitEvidence(faultAcceptance(ctx.pool, 'BEFORE'), ctx.storage, ctx.input))
      .rejects.toMatchObject({ code: 'EVIDENCE_UPLOAD_UNCERTAIN' });
    const job = await ctx.job();
    expect(job.state).toBe('UPLOADING');
    expect(await readFile(join(ctx.root, job.staging_key))).toEqual(file);
    expect(await ctx.audit(job.id)).toEqual({ success: 0, pending: 0 });
    expect((await ctx.content(job.id)).status).toBe(404);
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await utimes(join(ctx.root, job.staging_key), old, old);
    expect((await cleanupEvidence(ctx.pool, ctx.storage)).removed_objects).toBe(0);
    await access(join(ctx.root, job.staging_key));
    await ctx.expire(job.id);
    expect(await processEvidenceJob(ctx.pool, ctx.storage, job.id, true)).toBe(true);
    expect(await processEvidenceJob(ctx.pool, ctx.storage, job.id)).toBe(true);
    expect((await ctx.content(job.id)).status).toBe(200);
    expect(await ctx.audit(job.id)).toEqual({ success: 1, pending: 1 });
  });

  it('menyelesaikan acknowledgment COMMIT yang hilang dan replay dengan identity yang sama', async () => {
    const ctx = await fixture();
    const response = await submitEvidence(faultAcceptance(ctx.pool, 'AFTER'), ctx.storage, ctx.input);
    expect(response.row.storage_state).toBe('READY');
    const replay = await ctx.post();
    expect(replay.body.data).toMatchObject({ status: 'READY', evidence_id: response.row.id, replayed: true });
    expect(await ctx.audit(response.row.id)).toEqual({ success: 1, pending: 1 });
    const denied = await ctx.post().set('x-test-scope', 'outside');
    expect(denied.status).toBe(404);
    expect((await ctx.content(response.row.id).set('x-test-scope', 'outside')).status).toBe(404);
    expect((await ctx.content(response.row.id).set('x-test-scope', 'purchasing')).status).toBe(403);
  });

  it('menerbitkan 202 saat finalisasi gagal dan melanjutkan dari final yang sudah benar', async () => {
    const ctx = await fixture();
    ctx.storage.beforeFinalize = () => { throw new Error('EVIDENCE_STORAGE_FAILED'); };
    const pending = await ctx.post();
    expect(pending.status, JSON.stringify(pending.body)).toBe(202);
    expect(pending.body.data).toMatchObject({ status: 'PENDING_FINALIZE' });
    const job = await ctx.job();
    expect((await ctx.content(job.id)).body.error.code).toBe('EVIDENCE_NOT_READY');
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await utimes(join(ctx.root, job.staging_key), old, old);
    expect((await cleanupEvidence(ctx.pool, ctx.storage)).removed_objects).toBe(0);

    ctx.storage.beforeFinalize = undefined;
    ctx.storage.afterPublish = () => { throw new Error('EVIDENCE_STORAGE_FAILED'); };
    await ctx.expire(job.id);
    await processEvidenceJob(ctx.pool, ctx.storage, job.id);
    expect(await readFile(join(ctx.root, job.id))).toEqual(file);
    expect(await ctx.audit(job.id)).toEqual({ success: 0, pending: 1 });
    ctx.storage.afterPublish = undefined;
    await ctx.expire(job.id);
    const workers = await Promise.all(Array.from({ length: 3 }, () => processEvidenceJob(ctx.pool, ctx.storage, job.id)));
    expect(workers.filter(Boolean)).toHaveLength(1);
    expect((await ctx.content(job.id)).status).toBe(200);
    expect(await ctx.audit(job.id)).toEqual({ success: 1, pending: 1 });
    await unlink(join(ctx.root, job.id));
    expect((await ctx.content(job.id)).body.error.code).toBe('EVIDENCE_INTEGRITY_FAILED');
  });

  it('memblokir worker yang lease-nya dipindah dan gagal permanen jika checksum final berbeda', async () => {
    const ctx = await fixture();
    ctx.storage.afterPublish = async () => {
      const job = await ctx.job();
      await ctx.pool.query("UPDATE evidence_upload_jobs SET lease_token=$2,lease_until=clock_timestamp()+interval '2 minutes' WHERE id=$1",
        [job.id, randomUUID()]);
    };
    const pending = await ctx.post();
    expect(pending.status).toBe(202);
    const job = await ctx.job();
    expect(job.state).toBe('PENDING_FINALIZE');
    expect(await ctx.audit(job.id)).toEqual({ success: 0, pending: 1 });

    await unlink(join(ctx.root, job.id)); // Simulate replaced bytes in isolated test storage.
    await writeFile(join(ctx.root, job.id), Buffer.alloc(file.length), { mode: 0o600 });
    ctx.storage.afterPublish = undefined;
    await ctx.expire(job.id);
    await processEvidenceJob(ctx.pool, ctx.storage, job.id);
    const detail = await request(ctx.app).get('/evidence/' + job.id);
    expect(detail.body.data.status).toBe('FAILED');
    expect(await ctx.audit(job.id)).toEqual({ success: 0, pending: 1 });
    expect(await readFile(join(ctx.root, job.id))).toEqual(Buffer.alloc(file.length));
  });

  it('melindungi file aktif saat cleanup konkuren dan menolak target lintas mode atau tidak ada', async () => {
    const ctx = await fixture();
    const staged = Promise.withResolvers<string>();
    const resume = Promise.withResolvers<void>();
    ctx.storage.afterStage = async (key) => {
      const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
      await utimes(join(ctx.root, key), old, old);
      staged.resolve(key);
      await resume.promise;
    };
    const uploading = submitEvidence(ctx.pool, ctx.storage, ctx.input);
    void uploading.catch(staged.reject);
    try {
      const key = await staged.promise;
      expect((await cleanupEvidence(ctx.pool, ctx.storage)).removed_objects).toBe(0);
      expect(await readFile(join(ctx.root, key))).toEqual(file);
    } finally {
      resume.resolve();
    }
    expect((await uploading).row.storage_state).toBe('READY');
    const unavailable = await request(ctx.app).get('/evidence').query({ mode: 'ACTUAL' });
    expect(unavailable.body.error.code).toBe('SOURCE_NOT_AVAILABLE');
    await expect(submitEvidence(ctx.pool, ctx.storage, { ...ctx.input, stockLineId: randomUUID() }))
      .rejects.toMatchObject({ statusCode: 404 });
    const { rows: [actual] } = await ctx.pool.query<{ id: string }>(
      `WITH context AS (
         INSERT INTO cutoff_contexts(warehouse_id,cutoff_date,cutoff_time,mode,status)
         VALUES($1,'2026-12-12','08:00','ACTUAL','UNVERIFIED') RETURNING id
       ), imported AS (
         INSERT INTO import_batches(warehouse_id,kind,mode,status,file_name,file_size_bytes,row_count,created_by,cutoff_id)
         SELECT $1,'STOCK','ACTUAL','COMMITTED','isolated-mode-probe',1,1,$2,id FROM context RETURNING id,cutoff_id
       ), snapshot AS (
         INSERT INTO stock_snapshots(batch_id,cutoff_id) SELECT id,cutoff_id FROM imported RETURNING id
       ), raw AS (
         INSERT INTO staging_rows(batch_id,row_number,raw_payload) SELECT id,1,'{}' FROM imported RETURNING id
       )
       INSERT INTO stock_lines(snapshot_id,material_id,uom,system_quantity,source_row_id)
       SELECT s.id,m.id,'KG',10,r.id FROM snapshot s CROSS JOIN raw r
       CROSS JOIN materials m WHERE m.code='UJI-MAT-01' AND m.mode='UJI' RETURNING id::text`,
      [ctx.created.warehouse.id, ctx.input.actor.accountId],
    );
    await expect(submitEvidence(ctx.pool, ctx.storage, { ...ctx.input, stockLineId: actual.id }))
      .rejects.toMatchObject({ statusCode: 404 });
  });

  it('memverifikasi metadata legacy sebelum READY dan menolak nested evidence dengan scope berbeda', async () => {
    const ctx = await fixture();
    const key = await ctx.storage.write((async function* () { yield file; })());
    const { rows: [legacy] } = await ctx.pool.query<{ id: string }>(
      `INSERT INTO evidence(stock_line_id,file_name,media_type,size_bytes,file_hash,private_storage_key,created_by)
       VALUES($1,'legacy.png','image/png',$2,$3,$4,$5) RETURNING id::text`,
      [ctx.input.stockLineId, key.size, key.sha256, key.key, ctx.input.actor.accountId],
    );
    expect((await request(ctx.app).get('/evidence/' + legacy.id)).body.data.status).toBe('LEGACY_UNVERIFIED');
    expect((await ctx.content(legacy.id).set('x-test-scope','outside')).status).toBe(404);
    expect((await ctx.content(legacy.id)).status).toBe(200);
    expect((await request(ctx.app).get('/evidence/' + legacy.id)).body.data.status).toBe('READY');
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await utimes(join(ctx.root, key.key), old, old);
    expect((await cleanupEvidence(ctx.pool, ctx.storage)).removed_objects).toBe(0);
  });

  it('menolak MIME tidak sesuai, membersihkan multipart dan mencoba ulang kegagalan storage', async () => {
    const ctx = await fixture();
    const privateTemp = await mkdtemp(join(tmpdir(), 'siris-multipart-test-'));
    roots.push(privateTemp);
    vi.stubEnv('TMPDIR', privateTemp);
    const invalid = await ctx.post(randomUUID(), 'application/pdf');
    expect(invalid.status).toBe(422);
    await vi.waitFor(async () => expect(await readdir(privateTemp)).toEqual([]));
    ctx.storage.failWrite = true;
    expect((await ctx.post()).status).toBe(503);
    const job = await ctx.job();
    await ctx.expire(job.id);
    ctx.storage.failWrite = false;
    expect((await ctx.post()).body.data).toMatchObject({ evidence_id: job.id, status: 'READY' });
  });
});
