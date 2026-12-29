import { xlsx } from '../fixtures/synthetic-xlsx.mjs';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';
import { TabularSourceAdapter } from '../../apps/api/src/modules/imports/tabular-source-adapter.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const app = createApp();

function csv(rows: string[][]): Buffer {
  return Buffer.from(rows.map((row) => row.map((cell) => (`"${cell.replace(/"/g, '""')}"`)).join(',')).join('\n') + '\n', 'utf8');
}

async function login(role: 'PURCHASING' | 'WAREHOUSE' = 'PURCHASING'): Promise<{ cookie: string; csrf: string }> {
  const response = await request(app).post('/api/v1/auth/login')
    .set('Origin', env.ALLOWED_ORIGIN)
    .send({
      username: process.env[`SIRIS_UJI_${role}_USERNAME`],
      password: process.env[`SIRIS_UJI_${role}_PASSWORD`],
    });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const cookies = response.headers['set-cookie'] as unknown as string[];
  const cookie = cookies.map((item) => item.split(';')[0]).join('; ');
  const csrf = decodeURIComponent(cookie.match(/(?:^|;\s*)siris_csrf=([^;]+)/)?.[1] ?? '');
  return { cookie, csrf };
}

describe.skipIf(!enabled)('Unggah CSV/XLSX UJI dengan validasi tipe, ukuran, dan kolom (PostgreSQL)', () => {
  it('menerima CSV EXPECTED dan menyimpan staging pada database', async () => {
    const pool = getDbPool();
    const warehouse = await pool.query<{ id: string }>(
      `SELECT w.id::text AS id FROM warehouses w
       JOIN user_warehouses uw ON uw.warehouse_id=w.id
       JOIN users u ON u.id=uw.user_id
       WHERE u.username=$1 ORDER BY w.created_at LIMIT 1`, [process.env.SIRIS_UJI_PURCHASING_USERNAME],
    );
    const warehouseId = warehouse.rows[0].id;
    const { cookie, csrf } = await login();
    const metadata = {
      kind: 'EXPECTED', warehouse_id: warehouseId, mode: 'UJI', contract_version: 'proposed-0.1',
      source_name: 'uji-expected.csv', source_reference: `UJI-CSV-${randomUUID().slice(0, 8)}`,
    };
    const content = Buffer.from('\uFEFFsep=;\r\n' + [
      ['source_ref', 'material_code', 'supplier_code', 'uom', 'requested_date', 'expected_quantity'],
      ['UJI-IN-CSV-001', 'UJI-MAT-01', 'UJI-SUP-01', 'KG', '2026-11-10', '10,250000'],
      ['UJI-IN-CSV-002', 'UJI-MAT-02', 'UJI-SUP-01', 'KG', '2026-11-11', '2.000000'],
    ].map((row) => row.join(';')).join('\r\n'));
    const response = await request(app).post('/api/v1/imports')
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .set('Idempotency-Key', randomUUID())
      .field('metadata', JSON.stringify(metadata))
      .attach('file', content, { filename: 'uji-expected.csv', contentType: 'text/csv' });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
      expect(response.body.data).toMatchObject({ kind: 'EXPECTED', status: 'STAGED', row_count: 2, source_adapter_version: 'uji-tabular/candidate-0.3' });
    const rows = await pool.query("SELECT row_number, normalized_payload->>'expected_quantity' AS quantity FROM staging_rows WHERE batch_id=$1 ORDER BY row_number", [response.body.data.batch_id]);
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows[0].quantity).toBe('10.250000');
    await closeDbPool();
  }, 30_000);

  it('memetakan QTY AKHIR dan QTY TERSEDIA terpisah serta menolak file tanpa saldo', async () => {
    const pool = getDbPool();
    const { rows: [warehouse] } = await pool.query<{ id: string }>(
      `SELECT uw.warehouse_id::text AS id FROM user_warehouses uw JOIN users u ON u.id=uw.user_id
       WHERE u.username=$1 ORDER BY uw.created_at LIMIT 1`, [process.env.SIRIS_UJI_WAREHOUSE_USERNAME],
    );
    const { rows: [cutoff] } = await pool.query<{ id: string }>(
      `INSERT INTO cutoff_contexts(warehouse_id,cutoff_date,cutoff_time,mode,status)
       VALUES ($1,'2026-11-10','08:00','UJI','SIMULATED') RETURNING id::text`, [warehouse.id],
    );
    const { cookie, csrf } = await login('WAREHOUSE');
    const headers = { Cookie: cookie, 'X-CSRF-Token': csrf, Origin: env.ALLOWED_ORIGIN };
    const upload = (table: string[][]) => request(app).post('/api/v1/imports').set(headers)
      .field('metadata', JSON.stringify({ kind: 'STOCK', warehouse_id: warehouse.id, mode: 'UJI',
        cutoff_id: cutoff.id, source_name: 'uji-stock.csv', source_reference: randomUUID(), contract_version: 'proposed-0.1' }))
      .attach('file', csv(table), { filename: 'uji-stock.csv', contentType: 'text/csv' });
    const unavailable = await upload([['material_code','uom','QTY TERSEDIA'], ['UJI-MAT-01','KG','75']]);
    expect(unavailable.status).toBe(422);
    expect(unavailable.body.error.code).toBe('INVALID_FILE');
    expect(unavailable.body.error.message).toContain('system_quantity');
    const opnameAsStock = await upload([
      ['material_code', 'uom', 'is_counted', 'system_quantity'],
      ['UJI-MAT-01', 'KG', 'false', '0'],
    ]);
    expect(opnameAsStock.status).toBe(422);
    expect(opnameAsStock.body.error).toMatchObject({
      code: 'INVALID_FILE',
      message: expect.stringContaining('Impor Hasil Opname'),
    });
    const staged = await upload([
      ['material_code','uom','QTY AKHIR','QTY TERSEDIA','unmapped_label'],
      ['UJI-MAT-01','KG','100','75','field parser'],
      ['UJI-MAT-02','L','-10','','metadata'],
    ]);
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    const path = '/api/v1/imports/' + staged.body.data.batch_id;
    const validation = await request(app).post(path + '/validation').set(headers).send({});
    expect(validation.body.data?.status, JSON.stringify(validation.body)).toBe('VALID');
    const save = await request(app).post(path + '/commit').set(headers).set('Idempotency-Key', randomUUID()).send({
      preview_fingerprint: validation.body.data.fingerprint,
      warning_set_hash: validation.body.data.warning_set_hash,
    });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(save.body.data.state).toBe('COMMITTED');
    const { rows } = await pool.query(
      `SELECT l.system_quantity::text,l.available_quantity::text, sr.row_number,
              (SELECT count(*)::int FROM stock_support_rows x WHERE x.snapshot_id=s.id) AS support_count
       FROM stock_snapshots s JOIN stock_lines l ON l.snapshot_id=s.id
       JOIN staging_rows sr ON sr.id=l.source_row_id AND sr.batch_id=s.batch_id
       WHERE s.batch_id=$1 ORDER BY sr.row_number`, [staged.body.data.batch_id],
    );
    expect(rows).toEqual([
      { system_quantity: '100.000000', available_quantity: '75.000000', row_number: 1, support_count: 0 },
      { system_quantity: '-10.000000', available_quantity: null, row_number: 2, support_count: 0 },
    ]);
  });

  it('menolak ekstensi tidak dikenal dan kolom wajib yang hilang', async () => {
    const { cookie, csrf } = await login();
    const pool = getDbPool();
    const warehouse = await pool.query<{ id: string }>(
      `SELECT w.id::text AS id FROM warehouses w
       JOIN user_warehouses uw ON uw.warehouse_id=w.id
       JOIN users u ON u.id=uw.user_id
       WHERE u.username=$1 ORDER BY w.created_at LIMIT 1`, [process.env.SIRIS_UJI_PURCHASING_USERNAME],
    );
    const metadata = {
      kind: 'EXPECTED', warehouse_id: warehouse.rows[0].id, mode: 'UJI', contract_version: 'proposed-0.1',
      source_name: 'uji.txt', source_reference: 'UJI-TXT-001',
    };
    const badType = await request(app).post('/api/v1/imports')
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .field('metadata', JSON.stringify(metadata))
      .attach('file', Buffer.from('source_ref\nabc\n'), { filename: 'uji.txt', contentType: 'text/plain' });
    expect(badType.status).toBe(400);
    expect(badType.body.error.code).toBe('INVALID_FILE_TYPE');

    const missingColumns = await request(app).post('/api/v1/imports')
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .field('metadata', JSON.stringify({ ...metadata, source_name: 'uji.csv' }))
      .attach('file', csv([['source_ref'], ['UJI-IN-001']]), { filename: 'uji.csv', contentType: 'text/csv' });
    expect(missingColumns.status, JSON.stringify(missingColumns.body)).toBe(422);
    expect(missingColumns.body.error.code).toBe('INVALID_FILE');
    await closeDbPool();
  }, 30_000);

  it('menolak berkas yang melebihi batas ukuran operasional UJI', async () => {
    const { cookie, csrf } = await login();
    const pool = getDbPool();
    const warehouse = await pool.query<{ id: string }>(
      `SELECT w.id::text AS id FROM warehouses w
       JOIN user_warehouses uw ON uw.warehouse_id=w.id
       JOIN users u ON u.id=uw.user_id
       WHERE u.username=$1 ORDER BY w.created_at LIMIT 1`, [process.env.SIRIS_UJI_PURCHASING_USERNAME],
    );
    const metadata = {
      kind: 'EXPECTED', warehouse_id: warehouse.rows[0].id, mode: 'UJI', contract_version: 'proposed-0.1',
      source_name: 'uji-besar.csv', source_reference: 'UJI-BESAR-001',
    };
    const oversized = Buffer.concat([
      Buffer.from('source_ref,material_code,supplier_code,uom,requested_date,expected_quantity\n', 'utf8'),
      Buffer.alloc(env.SIRIS_UJI_IMPORT_MAX_BYTES + 1, 0x61),
    ]);
    const response = await request(app).post('/api/v1/imports')
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .field('metadata', JSON.stringify(metadata))
      .attach('file', oversized, { filename: 'uji-besar.csv', contentType: 'text/csv' });
    expect(response.status, JSON.stringify(response.body)).toBe(413);
    await closeDbPool();
  }, 30_000);

  it('menerima XLSX sheet pertama untuk STOCK dengan alias QTY AKHIR', async () => {
    const parsed = new TabularSourceAdapter('STOCK').parse(
      xlsx([['KODE BARANG', 'SATUAN', 'QTY TERSEDIA', 'QTY AKHIR'], ['UJI-MAT-01', 'KG', null, '12.500000']], { prefixed: true }),
      'balance', 'uji-stock.xlsx', 'proposed-0.1', { kind: 'STOCK', warehouse_id: 'x', mode: 'UJI',
        source_name: 'uji-stock.xlsx', source_reference: 'UJI-XLSX-001', contract_version: 'proposed-0.1' },
    );
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].normalized).toMatchObject({ system_quantity: '12.500000', available_quantity: null, material_code: 'UJI-MAT-01' });
    const count = new TabularSourceAdapter('COUNT').parse(xlsx([
      ['material_code', 'uom', 'physical_quantity', 'count_status'],
      ['UJI-MAT-01', 'KG', 0, 'COUNTED'], ['UJI-MAT-02', 'KG', null, 'NOT_COUNTED'],
    ], { prefixed: true }), 'file', 'uji-count.xlsx', 'proposed-0.1', {});
    expect(count.rows.map(({ normalized }) => normalized)).toMatchObject([
      { physical_quantity: '0', is_counted: true }, { physical_quantity: null, is_counted: false },
    ]);
    const bad = (() => {
      try {
        new TabularSourceAdapter('STOCK').parse(
          xlsx([['material_code', 'uom', 'unknown'], ['UJI-MAT-01', 'KG', '12']]),
          'balance', 'uji-stock.xlsx', 'proposed-0.1', { kind: 'STOCK', warehouse_id: 'x', mode: 'UJI',
            source_name: 'uji-stock.xlsx', source_reference: 'UJI-XLSX-002', contract_version: 'proposed-0.1' },
        );
        return null;
      } catch (error) { return error as Error; }
    })();
    expect(bad).toBeInstanceOf(Error);
    await closeDbPool();
  });
});
