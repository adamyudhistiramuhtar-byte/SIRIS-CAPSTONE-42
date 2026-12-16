import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const app = createApp();

async function loginWarehouse(): Promise<{ cookie: string; csrf: string }> {
  const response = await request(app).post('/api/v1/auth/login')
    .set('Origin', env.ALLOWED_ORIGIN)
    .send({
      username: process.env.SIRIS_UJI_WAREHOUSE_USERNAME,
      password: process.env.SIRIS_UJI_WAREHOUSE_PASSWORD,
    });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const cookies = response.headers['set-cookie'] as unknown as string[];
  const cookie = cookies.map((item) => item.split(';')[0]).join('; ');
  const csrf = decodeURIComponent(cookie.match(/(?:^|;\s*)siris_csrf=([^;]+)/)?.[1] ?? '');
  return { cookie, csrf };
}

describe.skipIf(!enabled)('B2.4 stage STOCK/COUNT dengan cutoff_id yang tidak ada (PostgreSQL)', () => {
  afterAll(async () => {
    await closeDbPool();
  });

  it.each([
    ['STOCK', 'stock.proposed-0.1.json'],
    ['COUNT', 'count.proposed-0.1.json'],
  ])('%s ditolak 422 CUTOFF_UNVERIFIED tanpa batch tersimpan dan dengan audit FAILURE', async (kind, fixtureName) => {
    const pool = getDbPool();
    const warehouse = await pool.query<{ id: string }>(
      `SELECT w.id::text AS id FROM warehouses w
       JOIN user_warehouses uw ON uw.warehouse_id=w.id
       JOIN users u ON u.id=uw.user_id
       WHERE u.username=$1 ORDER BY w.created_at LIMIT 1`, [process.env.SIRIS_UJI_WAREHOUSE_USERNAME],
    );
    const warehouseId = warehouse.rows[0].id;
    const missingCutoffId = randomUUID();
    const exists = await pool.query('SELECT 1 FROM cutoff_contexts WHERE id=$1', [missingCutoffId]);
    expect(exists.rowCount).toBe(0);

    const fixturePath = resolve(process.cwd(), 'database/fixtures/uji', fixtureName);
    // Salinan fixture di memori dengan cutoff_id acak; berkas fixture di database/ tidak diubah.
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as { metadata: Record<string, string> };
    fixture.metadata.cutoff_id = missingCutoffId;
    const upload = Buffer.from(JSON.stringify(fixture), 'utf8');
    const metadata = {
      kind,
      warehouse_id: warehouseId,
      mode: 'UJI',
      contract_version: 'proposed-0.1',
      source_name: fixture.metadata.source_name,
      source_reference: fixture.metadata.source_reference,
      cutoff_id: missingCutoffId,
    };
    const { cookie, csrf } = await loginWarehouse();
    const response = await request(app).post('/api/v1/imports')
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .set('Idempotency-Key', randomUUID())
      .field('metadata', JSON.stringify(metadata))
      .attach('file', upload, { filename: fixtureName, contentType: 'application/json' });

    expect(response.status, JSON.stringify(response.body)).toBe(422);
    expect(response.body.error).toMatchObject({ code: 'CUTOFF_UNVERIFIED', message: 'Cutoff UJI tidak ditemukan.' });
    expect(JSON.stringify(response.body)).not.toMatch(/foreign key|constraint|cutoff_contexts|23503/i);

    const batches = await pool.query('SELECT 1 FROM import_batches WHERE cutoff_id=$1', [missingCutoffId]);
    expect(batches.rowCount).toBe(0);

    const correlationId = response.body.error.correlation_id as string;
    const audit = await pool.query<{ outcome: string; context_safe: Record<string, unknown> }>(
      `SELECT outcome, context_safe FROM audit_events
       WHERE action='import.stage' AND correlation_id=$1`, [correlationId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].outcome).toBe('FAILURE');
    expect(audit.rows[0].context_safe).toMatchObject({ kind, failure_code: 'CUTOFF_UNVERIFIED' });
  }, 30_000);
});
