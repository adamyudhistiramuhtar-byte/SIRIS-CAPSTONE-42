import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const app = createApp();

describe.skipIf(!enabled)('SRS-21 GET /inbound/notifications dari evaluasi exception DB', () => {
  it('menurunkan notifikasi dari baris domain dan mencatat audit', async () => {
    const pool = getDbPool();
    const tag = randomUUID().slice(0, 8);
    const warehouse = await pool.query<{ id: string }>(
      `INSERT INTO warehouses(code,name,description,is_active) VALUES ($1,$2,$3,TRUE) RETURNING id::text AS id`,
      [`WHN-${tag}`, `Gudang notifikasi ${tag}`, 'Uji SRS-21'],
    );
    const warehouseId = warehouse.rows[0].id;
    const user = await pool.query<{ id: string }>("SELECT id::text AS id FROM users WHERE username=$1", [process.env.SIRIS_UJI_WAREHOUSE_USERNAME]);
    await pool.query('INSERT INTO user_warehouses(user_id,warehouse_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [user.rows[0].id, warehouseId]);
    const material = await pool.query<{ id: string }>("SELECT id::text AS id FROM materials WHERE mode='UJI' ORDER BY code LIMIT 1");
    const supplier = await pool.query<{ id: string }>("SELECT id::text AS id FROM suppliers WHERE mode='UJI' ORDER BY code LIMIT 1");
    const batch = await pool.query<{ id: string }>(
      `INSERT INTO import_batches(warehouse_id,kind,mode,status,file_name,file_size_bytes,row_count,created_by)
       VALUES ($1,'EXPECTED','UJI','COMMITTED','uji.csv',16,1,$2) RETURNING id::text AS id`,
      [warehouseId, user.rows[0].id],
    );
    const staging = await pool.query<{ id: string }>(
      `INSERT INTO staging_rows(batch_id,row_number,raw_payload,validation_status)
       VALUES ($1,1,'{}'::jsonb,'VALID') RETURNING id::text AS id`, [batch.rows[0].id],
    );
    const inbound = await pool.query<{ id: string }>(
      `INSERT INTO inbound_references(warehouse_id,mode,source_ref,material_id,supplier_id,uom,requested_date,expected_quantity,source_row_id)
       VALUES ($1,'UJI',$2,$3,$4,'KG','2026-11-10','10.000000',$5) RETURNING id::text AS id`,
      [warehouseId, `UJI-NOTIF-${tag}`, material.rows[0].id, supplier.rows[0].id, staging.rows[0].id],
    );
    await pool.query(
      `INSERT INTO commitment_events(inbound_id,event_ref,event_type,promised_date,event_at,source_row_id)
       VALUES ($1,'NOTIF-COM-1','INITIAL','2026-11-11','2026-11-10T08:00:00+07:00',$2)`,
      [inbound.rows[0].id, staging.rows[0].id],
    );
    await pool.query(
      `INSERT INTO receiving_events(inbound_id,event_ref,received_quantity,uom,received_at,is_closing,closing_reference,source_row_id)
       VALUES ($1,'NOTIF-RCV-1','4.000000','KG','2026-11-15T09:00:00+07:00',TRUE,'RCV-1',$2)`,
      [inbound.rows[0].id, staging.rows[0].id],
    );

    const login = await request(app).post('/api/v1/auth/login').set('Origin', env.ALLOWED_ORIGIN)
      .send({ username: process.env.SIRIS_UJI_WAREHOUSE_USERNAME, password: process.env.SIRIS_UJI_WAREHOUSE_PASSWORD });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[]).map((item) => item.split(';')[0]).join('; ');
    const response = await request(app).get('/api/v1/inbound/notifications')
      .set('Cookie', cookie).query({ warehouse_id: warehouseId, as_of: '2026-11-20' });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toMatchObject({
      warehouse_id: warehouseId, data_status: 'CANDIDATE', contract_status: 'CANDIDATE',
      source_status: 'DB_DOMAIN', source: 'inbound.exception.evaluation',
    });
    expect(response.body.data.items).toHaveLength(2);
    expect(response.body.data.items.map((item: { category: string }) => item.category).sort())
      .toEqual(['delivery_delay', 'quantity_mismatch']);
    const exceptions = await request(app).get('/api/v1/inbound/exceptions')
      .set('Cookie', cookie).query({ warehouse_id: warehouseId, as_of: '2026-11-20' });
    expect(exceptions.status, JSON.stringify(exceptions.body)).toBe(200);
    const canonical = exceptions.body.data.items[0].assessment;
    expect(exceptions.body.data.summary).toMatchObject({ operational_exception_count: 1, time_exception_count: 1,
      quantity_exception_count: 1 });
    for (const notification of response.body.data.items) {
      expect(notification).toMatchObject({ inbound_id: canonical.inbound_id, time: canonical.time,
        quantity: canonical.quantity, rules_version: canonical.rules_version, lifecycle: canonical.lifecycle });
    }
    const later = await request(app).get('/api/v1/inbound/notifications')
      .set('Cookie', cookie).query({ warehouse_id: warehouseId, as_of: '2026-11-21' });
    expect(later.body.data.items.map((item: { notification_id: string }) => item.notification_id))
      .toEqual(response.body.data.items.map((item: { notification_id: string }) => item.notification_id));
    const firstPage = await request(app).get('/api/v1/inbound/notifications')
      .set('Cookie', cookie).query({ warehouse_id: warehouseId, as_of: '2026-11-20', limit: 1 });
    const cursor = firstPage.body.data.next_cursor;
    expect(cursor).toEqual(expect.any(String));
    const secondPage = await request(app).get('/api/v1/inbound/notifications')
      .set('Cookie', cookie).query({ warehouse_id: warehouseId, as_of: '2026-11-20', limit: 1, cursor });
    expect(secondPage.body.data.items[0].notification_id).not.toBe(firstPage.body.data.items[0].notification_id);
    const earlier = await request(app).get('/api/v1/inbound/notifications')
      .set('Cookie', cookie).query({ warehouse_id: warehouseId, as_of: '2026-11-10' });
    expect(earlier.body.data.items).toEqual([]);
    const audit = await pool.query(
      "SELECT outcome FROM audit_events WHERE action='notification.read' AND warehouse_id=$1 ORDER BY created_at DESC LIMIT 1",
      [warehouseId],
    );
    expect(audit.rows[0]?.outcome).toBe('SUCCESS');
    await closeDbPool();
  }, 30_000);
});
