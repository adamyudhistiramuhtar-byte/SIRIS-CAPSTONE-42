import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const app = createApp();

describe.skipIf(!enabled)('SRS-49 audit lineage dari tabel domain (PostgreSQL)', () => {
  it('mengembalikan lineage batch beserta event audit yang sah pada scope gudang', async () => {
    const pool = getDbPool();
    const actor = await pool.query<{ id: string }>("SELECT id::text AS id FROM users WHERE username=$1", [process.env.SIRIS_UJI_WAREHOUSE_USERNAME]);
    const warehouse = await pool.query<{ id: string }>(
      `SELECT w.id::text AS id FROM warehouses w
       JOIN user_warehouses uw ON uw.warehouse_id=w.id
       WHERE uw.user_id=$1 ORDER BY w.created_at LIMIT 1`, [actor.rows[0].id],
    );
    const warehouseId = warehouse.rows[0].id;
    const batch = await pool.query<{ id: string }>(
      `INSERT INTO import_batches
         (warehouse_id, kind, mode, status, file_name, file_size_bytes, row_count, created_by,
          source_hash, source_adapter_version, contract_version, source_reference)
       VALUES ($1,'EXPECTED','UJI','STAGED','uji.csv',16,1,$2,$3,'uji-tabular/candidate-0.1','proposed-0.1','UJI-LINEAGE')
       RETURNING id::text AS id`,
      [warehouseId, actor.rows[0].id, 'a'.repeat(64)],
    );
    const correlationId = randomUUID();
    await pool.query(
      `INSERT INTO audit_events(actor_id,warehouse_id,mode,batch_id,action,outcome,correlation_id,context_safe)
       VALUES ($1,$2,'UJI',$3,'import.stage','SUCCESS',$4,'{"step":"staged"}'::jsonb)`,
      [actor.rows[0].id, warehouseId, batch.rows[0].id, correlationId],
    );
    const login = await request(app).post('/api/v1/auth/login').set('Origin', env.ALLOWED_ORIGIN)
      .send({ username: process.env.SIRIS_UJI_WAREHOUSE_USERNAME, password: process.env.SIRIS_UJI_WAREHOUSE_PASSWORD });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[]).map((item) => item.split(';')[0]).join('; ');
    const response = await request(app).get('/api/v1/audit/lineage')
      .set('Cookie', cookie).query({ warehouse_id: warehouseId, batch_id: batch.rows[0].id });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.batch).toMatchObject({
      batch_id: batch.rows[0].id, kind: 'EXPECTED', source_hash: 'a'.repeat(64),
      source_adapter_version: 'uji-tabular/candidate-0.1', contract_version: 'proposed-0.1',
    });
    expect(response.body.data.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'import.stage', outcome: 'SUCCESS', correlation_id: correlationId }),
    ]));
    const audit = await pool.query(
      "SELECT outcome FROM audit_events WHERE action='audit.lineage.read' AND batch_id=$1 ORDER BY created_at DESC LIMIT 1",
      [batch.rows[0].id],
    );
    expect(audit.rows[0]?.outcome).toBe('SUCCESS');
    const periodCorrelation = randomUUID();
    const safeFields = { row_count: 1, password: 'not-for-the-audit-view', signed_url: 'not-for-the-audit-view' };
    await pool.query(
      `INSERT INTO audit_events(actor_id,warehouse_id,mode,batch_id,action,outcome,correlation_id,context_safe,created_at)
       SELECT $1,$2,'UJI',$3,'import.stage','SUCCESS',$4,$5::jsonb, time
       FROM unnest(ARRAY['2026-12-11T17:00:00.000001Z'::timestamptz,'2026-12-12T16:59:59.999999Z',
         '2026-12-12T17:00:00.000000Z']) AS time`,
      [actor.rows[0].id, warehouseId, batch.rows[0].id, periodCorrelation, JSON.stringify(safeFields)],
    );
    const filter = { warehouse_id: warehouseId, correlation_id: periodCorrelation, from: '2026-12-12',
      to: '2026-12-12', outcome: 'SUCCESS', limit: 1 };
    const first = await request(app).get('/api/v1/audit/events').set('Cookie', cookie).query(filter);
    expect(first.status).toBe(200);
    expect(first.body.data.events[0]).toMatchObject({ time_exact: '2026-12-12T16:59:59.999999Z', context_safe: { row_count: 1 } });
    expect(first.body.data.events[0].context_safe).not.toHaveProperty('password');
    expect(first.body.data.events[0].context_safe).not.toHaveProperty('signed_url');
    const cursor = first.body.data.next_cursor;
    const second = await request(app).get('/api/v1/audit/events').set('Cookie', cookie).query({ ...filter, cursor });
    expect(second.body.data.events[0].time_exact).toBe('2026-12-11T17:00:00.000001Z');
    expect(second.body.data.next_cursor).toBeNull();
    const mismatch = await request(app).get('/api/v1/audit/events').set('Cookie', cookie).query({ ...filter, cursor, outcome: 'FAILURE' });
    expect(mismatch.body.error.code).toBe('INVALID_CURSOR');
    const { rows: [foreign] } = await pool.query<{ id: string }>(
      'INSERT INTO warehouses(code,name) VALUES($1,$1) RETURNING id::text', ['AUD-' + randomUUID().slice(0, 8)],
    );
    const foreignEvent = await pool.query<{ id: string }>(
      `INSERT INTO audit_events(actor_id,warehouse_id,mode,action,outcome,correlation_id)
       VALUES($1,$2,'UJI','evidence.read','SUCCESS',$3) RETURNING id::text`,
      [actor.rows[0].id, foreign.id, randomUUID()],
    );
    const denied = await request(app).get('/api/v1/audit/events/' + foreignEvent.rows[0].id)
      .set('Cookie', cookie).query({ warehouse_id: warehouseId });
    expect(denied.status).toBe(404);
    await expect(pool.query('UPDATE audit_events SET outcome=$2 WHERE correlation_id=$1', [periodCorrelation, 'FAILURE']))
      .rejects.toMatchObject({ code: '55000' });
    await closeDbPool();
  }, 30_000);
});
