import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const app = createApp();

describe.skipIf(!enabled)('SRS-22 GET /materials/work-orders dari tabel dan seed UJI', () => {
  it('membaca referensi material WO UJI dengan role dan gudang yang sah', async () => {
    const pool = getDbPool();
    const tag = randomUUID().slice(0, 8);
    const user = await pool.query<{ id: string }>("SELECT id::text AS id FROM users WHERE username=$1", [process.env.SIRIS_UJI_PURCHASING_USERNAME]);
    const warehouse = await pool.query<{ id: string }>(
      "INSERT INTO warehouses(code,name,description,is_active) VALUES ($1,$2,$3,TRUE) RETURNING id::text AS id",
      [`WHW-${tag}`, `Gudang WO ${tag}`, 'Isolasi uji SRS-22'],
    );
    await pool.query("INSERT INTO user_warehouses(user_id,warehouse_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [user.rows[0].id, warehouse.rows[0].id]);
    await pool.query(
      `INSERT INTO materials(id,code,mode,name) VALUES ($1,'UJI-MAT-01','UJI','Material UJI 01')
       ON CONFLICT (mode,code) DO NOTHING`, [randomUUID()],
    );
    const material = await pool.query<{ id: string }>("SELECT id::text AS id FROM materials WHERE mode='UJI' AND code='UJI-MAT-01'");
    await pool.query(
      `INSERT INTO work_order_materials(warehouse_id,work_order_ref,material_id,required_quantity,uom,data_status)
       VALUES ($1,'UJI-WO-001',$2,'4.000000','KG','UJI') ON CONFLICT DO NOTHING`,
      [warehouse.rows[0].id, material.rows[0].id],
    );
    await pool.query(
      `INSERT INTO work_order_materials(warehouse_id,work_order_ref,material_id,required_quantity,uom,data_status)
       VALUES ($1,'UJI-WO-001',$2,'30','PCS','UJI'), ($1,'UJI-WO-002',$2,'12','KG','ACTUAL')`,
      [warehouse.rows[0].id, material.rows[0].id],
    );
    const login = await request(app).post('/api/v1/auth/login').set('Origin', env.ALLOWED_ORIGIN)
      .send({ username: process.env.SIRIS_UJI_PURCHASING_USERNAME, password: process.env.SIRIS_UJI_PURCHASING_PASSWORD });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[]).map((item) => item.split(';')[0]).join('; ');
    const response = await request(app).get('/api/v1/materials/work-orders')
      .set('Cookie', cookie).query({ warehouse_id: warehouse.rows[0].id, mode: 'UJI' });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toMatchObject({
      warehouse_id: warehouse.rows[0].id, data_status: 'UJI', contract_status: 'CANDIDATE', source_status: 'DB_DOMAIN',
    });
    expect(response.body.data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ work_order_ref: 'UJI-WO-001', material_code: 'UJI-MAT-01', required_quantity: '4.000000', uom: 'KG' }),
    ]));
    expect(response.body.data.items).toHaveLength(2);
    const filter = { warehouse_id: warehouse.rows[0].id, mode: 'UJI', work_order_ref: 'UJI-WO-001',
      material_code: 'UJI-MAT-01', limit: 1 };
    const page = await request(app).get('/api/v1/materials/work-orders').set('Cookie', cookie).query(filter);
    const cursor = page.body.data.next_cursor;
    expect(cursor).toEqual(expect.any(String));
    const second = await request(app).get('/api/v1/materials/work-orders').set('Cookie', cookie).query({ ...filter, cursor });
    expect(second.body.data.items[0]).toMatchObject({ required_quantity: '30.000000', uom: 'PCS', data_status: 'UJI' });
    expect(second.body.data.items[0]).not.toHaveProperty('available_quantity');
    expect(second.body.data.items[0]).not.toHaveProperty('ready_for_production');
    expect(second.body.data.next_cursor).toBeNull();
    const altered = await request(app).get('/api/v1/materials/work-orders').set('Cookie', cookie)
      .query({ ...filter, cursor, material_code: 'UJI-MAT-02' });
    expect(altered.body.error.code).toBe('INVALID_CURSOR');
    const filtered = await request(app).get('/api/v1/materials/work-orders').set('Cookie', cookie)
      .query({ ...filter, material_code: 'UNKNOWN' });
    expect(filtered.body.data.items).toEqual([]);
    const actual = await request(app).get('/api/v1/materials/work-orders').set('Cookie', cookie)
      .query({ ...filter, mode: 'ACTUAL' });
    expect(actual.status).toBe(422);
    expect(actual.body.error.code).toBe('SOURCE_NOT_AVAILABLE');
    const audit = await pool.query(
      "SELECT outcome FROM audit_events WHERE action='work_order.read' AND warehouse_id=$1 ORDER BY created_at DESC LIMIT 1",
      [warehouse.rows[0].id],
    );
    expect(audit.rows[0]?.outcome).toBe('SUCCESS');

    const forbidden = await request(app).get('/api/v1/materials/work-orders')
      .set('Cookie', cookie).query({ warehouse_id: '00000000-0000-4000-8000-0000000000ff' });
    expect(forbidden.status).toBe(403);
    await closeDbPool();
  }, 30_000);
});
