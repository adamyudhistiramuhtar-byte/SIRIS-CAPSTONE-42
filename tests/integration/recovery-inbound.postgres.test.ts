import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const app = createApp();

async function login() {
  const response = await request(app).post('/api/v1/auth/login')
    .set('Origin', env.ALLOWED_ORIGIN)
    .send({ username: process.env.SIRIS_UJI_PURCHASING_USERNAME, password: process.env.SIRIS_UJI_PURCHASING_PASSWORD });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const cookies = response.headers['set-cookie'] as unknown as string[];
  const cookie = cookies.map((item) => item.split(';')[0]).join('; ');
  return { cookie, csrf: decodeURIComponent(cookie.match(/(?:^|;\s*)siris_csrf=([^;]+)/)?.[1] ?? '') };
}

async function stagedBatch() {
  const pool = getDbPool();
  const { cookie, csrf } = await login();
  const tag = randomUUID().slice(0, 8);
  const warehouse = await pool.query<{ id: string }>(
    "INSERT INTO warehouses(code,name,description,is_active) VALUES ($1,$2,$3,TRUE) RETURNING id::text AS id",
    [`WHR-${tag}`, `Gudang recovery ${tag}`, 'Isolasi uji SRS-17'],
  );
  const user = await pool.query<{ id: string }>(
    "SELECT id::text AS id FROM users WHERE username=$1", [process.env.SIRIS_UJI_PURCHASING_USERNAME],
  );
  await pool.query("INSERT INTO user_warehouses(user_id,warehouse_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [user.rows[0].id, warehouse.rows[0].id]);
  const key = randomUUID();
  const metadata = {
    kind: 'EXPECTED', warehouse_id: warehouse.rows[0].id, mode: 'UJI', contract_version: 'proposed-0.1',
    source_name: 'uji-recovery.csv', source_reference: `UJI-REC-${randomUUID().slice(0, 8)}`,
  };
  const header = 'source_ref,material_code,supplier_code,uom,requested_date,expected_quantity\n';
  const rows = 'UJI-IN-REC-001,UJI-MAT-01,UJI-SUP-01,KG,2026-11-10,10.000000\n';
  const staged = await request(app).post('/api/v1/imports')
    .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
    .set('Idempotency-Key', key)
    .field('metadata', JSON.stringify(metadata))
    .attach('file', Buffer.from(header + rows, 'utf8'), { filename: 'uji-recovery.csv', contentType: 'text/csv' });
  expect(staged.status, JSON.stringify(staged.body)).toBe(201);
  const validated = await request(app).post(`/api/v1/imports/${staged.body.data.batch_id}/validation`)
    .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN).send({});
  expect(validated.status, JSON.stringify(validated.body)).toBe(200);
  return { cookie, csrf, batchId: staged.body.data.batch_id as string, warehouseId: warehouse.rows[0].id };
}

describe.skipIf(!enabled)('SRS-17 recovery inbound (PostgreSQL)', () => {
  it('mengklasifikasikan EXPIRED dan memulihkan lewat revalidasi yang idempoten', async () => {
    const pool = getDbPool();
    const { cookie, csrf, batchId } = await stagedBatch();
    await pool.query("UPDATE import_batches SET preview_expires_at=CURRENT_TIMESTAMP - interval '1 hour' WHERE id=$1", [batchId]);
    const get = await request(app).get(`/api/v1/imports/${batchId}/recovery`).set('Cookie', cookie);
    expect(get.status, JSON.stringify(get.body)).toBe(200);
    expect(get.body.data).toMatchObject({ outcome: 'EXPIRED', stable_batch_uuid: batchId, allowed_actions: ['REVALIDATE'], retry_mutation: true });

    const key = randomUUID();
    await pool.query(
      `INSERT INTO idempotency_records (idempotency_key, actor_id, action_type, status, expires_at)
       SELECT $1,created_by,'import.recovery','IN_PROGRESS',CURRENT_TIMESTAMP - interval '1 hour'
       FROM import_batches WHERE id=$2`, [key, batchId],
    );
    const recover = () => request(app).post(`/api/v1/imports/${batchId}/recovery`)
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .set('Idempotency-Key', key).send({ action: 'REVALIDATE' });
    const concurrent = await Promise.all([recover(), recover()]);
    expect(concurrent.map((response) => response.status)).toEqual([200, 200]);
    const post = concurrent.find((response) => response.body.data.replayed !== true)!;
    expect(concurrent.filter((response) => response.body.data.replayed === true)).toHaveLength(1);
    expect(post.status, JSON.stringify(post.body)).toBe(200);
    expect(post.body.data).toMatchObject({ performed: true, batch_id: batchId });
    const replay = await request(app).post(`/api/v1/imports/${batchId}/recovery`)
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .set('Idempotency-Key', key).send({ action: 'REVALIDATE' });
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    expect(replay.body.data.replayed).toBe(true);
    expect(replay.body.data.preview.preview_revision_id).toBe(post.body.data.preview.preview_revision_id);
    const revisions = await pool.query('SELECT 1 FROM import_preview_revisions WHERE batch_id=$1', [batchId]);
    expect(revisions.rowCount).toBe(2);
    const recoveredAudit = await pool.query("SELECT 1 FROM audit_events WHERE batch_id=$1 AND action='import.recovery' AND outcome='SUCCESS'", [batchId]);
    expect(recoveredAudit.rowCount).toBe(1);
    await closeDbPool();
  }, 30_000);

  it('menolak mutasi UNKNOWN dan aksi yang tidak diizinkan', async () => {
    const pool = getDbPool();
    const { cookie, csrf, batchId } = await stagedBatch();
    const actor = await pool.query<{ id: string }>("SELECT id::text AS id FROM users WHERE username=$1", [process.env.SIRIS_UJI_PURCHASING_USERNAME]);
    await pool.query(
      `INSERT INTO idempotency_records (idempotency_key, actor_id, action_type, status, response_payload, expires_at)
       VALUES ($1, $2, 'import.stage', 'IN_PROGRESS', $3::jsonb, CURRENT_TIMESTAMP + interval '1 day')`,
      [randomUUID(), actor.rows[0].id, JSON.stringify({ batch_id: batchId })],
    );
    const unknown = await request(app).get(`/api/v1/imports/${batchId}/recovery`).set('Cookie', cookie);
    expect(unknown.body.data.outcome).toBe('UNKNOWN');
    expect(unknown.body.data.retry_mutation).toBe(false);
    const forced = await request(app).post(`/api/v1/imports/${batchId}/recovery`)
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .set('Idempotency-Key', randomUUID()).send({ action: 'REVALIDATE' });
    expect(forced.status, JSON.stringify(forced.body)).toBe(503);
    expect(forced.body.error.code).toBe('OUTCOME_UNKNOWN');
    await closeDbPool();
  }, 30_000);
});
