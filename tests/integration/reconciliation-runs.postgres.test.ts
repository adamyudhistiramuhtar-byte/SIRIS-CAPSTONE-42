import { randomUUID } from 'node:crypto';
import express, { type Application } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createReconciliationRouter } from '../../apps/api/src/modules/reconciliation/reconciliation.routes.js';
import { correlationIdMiddleware } from '../../apps/api/src/middleware/correlation-id.js';
import { errorHandler } from '../../apps/api/src/middleware/error-handler.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';

type Line = { material: string; uom: string; system: string; counted: boolean; physical: string | null };

/**
 * Persistensi run/line UC-12 dan riwayat UC-13 lewat route asli dan PostgreSQL.
 * Data disiapkan pada gudang UJI terisolasi per eksekusi; tidak mengubah perilaku D-05/D-06.
 */
describe.skipIf(!enabled)('B4.5/B4.6/B5.2/B5.3 run rekonsiliasi tersimpan (PostgreSQL)', () => {
  const tag = randomUUID().slice(0, 8);
  let app: Application;
  let actorId: string;
  let warehouseId: string;
  let cutoffId: string;
  const materials: Record<string, string> = {};

  async function stockSnapshot(lines: Line[]) {
    const pool = getDbPool();
    const batch = await pool.query<{ id: string }>(
      `INSERT INTO import_batches
         (warehouse_id, kind, mode, status, file_name, file_size_bytes, row_count, created_by, cutoff_id)
       VALUES ($1, 'STOCK', 'UJI', 'COMMITTED', 'uji-stock.json', 16, $2, $3, $4) RETURNING id::text AS id`,
      [warehouseId, lines.length, actorId, cutoffId],
    );
    const snapshot = await pool.query<{ id: string }>(
      'INSERT INTO stock_snapshots(batch_id, cutoff_id) VALUES ($1, $2) RETURNING id::text AS id',
      [batch.rows[0].id, cutoffId],
    );
    const ids: Record<string, string> = {};
    for (const [index, line] of lines.entries()) {
      const staging = await pool.query<{ id: string }>(
        `INSERT INTO staging_rows(batch_id, row_number, raw_payload, validation_status)
         VALUES ($1, $2, '{}'::jsonb, 'VALID') RETURNING id::text AS id`,
        [batch.rows[0].id, index + 1],
      );
      const inserted = await pool.query<{ id: string }>(
        `INSERT INTO stock_lines(snapshot_id, material_id, uom, system_quantity, source_row_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id::text AS id`,
        [snapshot.rows[0].id, materials[line.material], line.uom, line.system, staging.rows[0].id],
      );
      ids[line.material] = inserted.rows[0].id;
    }
    return { id: snapshot.rows[0].id, lineIds: ids };
  }

  async function countSession(lines: Line[]) {
    const pool = getDbPool();
    const batch = await pool.query<{ id: string }>(
      `INSERT INTO import_batches
         (warehouse_id, kind, mode, status, file_name, file_size_bytes, row_count, created_by, cutoff_id)
       VALUES ($1, 'COUNT', 'UJI', 'COMMITTED', 'uji-count.json', 16, $2, $3, $4) RETURNING id::text AS id`,
      [warehouseId, lines.length, actorId, cutoffId],
    );
    const session = await pool.query<{ id: string }>(
      'INSERT INTO count_sessions(batch_id, cutoff_id) VALUES ($1, $2) RETURNING id::text AS id',
      [batch.rows[0].id, cutoffId],
    );
    const ids: Record<string, string> = {};
    for (const [index, line] of lines.entries()) {
      const staging = await pool.query<{ id: string }>(
        `INSERT INTO staging_rows(batch_id, row_number, raw_payload, validation_status)
         VALUES ($1, $2, '{}'::jsonb, 'VALID') RETURNING id::text AS id`,
        [batch.rows[0].id, index + 1],
      );
      const inserted = await pool.query<{ id: string }>(
        `INSERT INTO count_lines(session_id, material_id, uom, is_counted, physical_quantity, source_row_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::text AS id`,
        [session.rows[0].id, materials[line.material], line.uom, line.counted, line.physical, staging.rows[0].id],
      );
      ids[line.material] = inserted.rows[0].id;
    }
    return { id: session.rows[0].id, lineIds: ids };
  }

  async function createRun(stockSnapshotId: string, countSessionId: string) {
    return request(app).post('/api/v1/inventory/reconciliations')
      .set('Idempotency-Key', randomUUID())
      .send({ stock_snapshot_id: stockSnapshotId, count_session_id: countSessionId });
  }

  async function storedRun(runId: string) {
    const pool = getDbPool();
    const header = await pool.query(
      `SELECT id::text AS id, stock_snapshot_id::text AS stock_snapshot_id, count_session_id::text AS count_session_id,
              created_by::text AS created_by, rule_version, created_at
       FROM reconciliation_runs WHERE id = $1`, [runId],
    );
    const lines = await pool.query(
      `SELECT material_id::text AS material_id, stock_line_id::text AS stock_line_id,
              count_line_id::text AS count_line_id, status, variance::text AS variance
       FROM reconciliation_lines WHERE run_id = $1 ORDER BY material_id`, [runId],
    );
    return { header: header.rows[0], lines: lines.rows };
  }

  beforeAll(async () => {
    const pool = getDbPool();
    const actor = await pool.query<{ id: string }>('SELECT id::text AS id FROM users WHERE username=$1',
      [process.env.SIRIS_UJI_WAREHOUSE_USERNAME]);
    actorId = actor.rows[0].id;
    const warehouse = await pool.query<{ id: string }>(
      `INSERT INTO warehouses(code, name, description, is_active)
       VALUES ($1, $2, 'Isolasi uji run rekonsiliasi', TRUE) RETURNING id::text AS id`,
      [`WHR-${tag}`, `Gudang run ${tag}`],
    );
    warehouseId = warehouse.rows[0].id;
    const cutoff = await pool.query<{ id: string }>(
      `INSERT INTO cutoff_contexts(id, warehouse_id, cutoff_date, cutoff_time, mode, status)
       VALUES ($1, $2, '2026-12-12', '23:59:00', 'UJI', 'SIMULATED') RETURNING id::text AS id`,
      [randomUUID(), warehouseId],
    );
    cutoffId = cutoff.rows[0].id;
    const master = await pool.query<{ id: string; code: string }>(
      "SELECT id::text AS id, code FROM materials WHERE mode='UJI' AND code IN ('UJI-MAT-01','UJI-MAT-02')",
    );
    for (const row of master.rows) materials[row.code] = row.id;
    expect(Object.keys(materials)).toHaveLength(2);

    app = express();
    app.use(correlationIdMiddleware);
    app.use(express.json());
    app.use('/api/v1', createReconciliationRouter({
      authenticate: (req, _res, next) => {
        req.authContext = {
          sessionId: `pg-${tag}`, csrfHash: 'pg-test', expiresAt: new Date(Date.now() + 3_600_000),
          actor: {
            accountId: actorId, username: 'uji_warehouse', displayName: 'UJI',
            role: 'WAREHOUSE', warehouses: [{ id: warehouseId, code: `WHR-${tag}`, name: 'Gudang run' }],
          },
        };
        next();
      },
      csrf: (_req, _res, next) => next(),
      resolveMaterialIds: async () => new Map(),
      getPool: getDbPool,
    }));
    app.use(errorHandler);
  });

  afterAll(async () => {
    await closeDbPool();
  });

  it('POST menyimpan header run, rule_version yang sama dengan respons, dan lines yang tertaut ke stock_line/count_line', async () => {
    const stock = await stockSnapshot([
      { material: 'UJI-MAT-01', uom: 'KG', system: '10.000000', counted: true, physical: null },
      { material: 'UJI-MAT-02', uom: 'L', system: '7.250000', counted: true, physical: null },
    ]);
    const count = await countSession([
      { material: 'UJI-MAT-01', uom: 'KG', system: '', counted: true, physical: '0.000000' },
      { material: 'UJI-MAT-02', uom: 'L', system: '', counted: false, physical: null },
    ]);

    const response = await createRun(stock.id, count.id);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const { run_id: runId, rule_version: ruleVersion } = response.body.data;
    expect(response.body.data).toMatchObject({ stock_snapshot_id: stock.id, count_session_id: count.id });

    const saved = await storedRun(runId);
    expect(saved.header).toMatchObject({
      id: runId, stock_snapshot_id: stock.id, count_session_id: count.id, created_by: actorId, rule_version: ruleVersion,
    });
    expect(saved.lines).toHaveLength(2);
    const byMaterial = Object.fromEntries(saved.lines.map((line) => [line.material_id, line]));
    expect(byMaterial[materials['UJI-MAT-01']]).toEqual({
      material_id: materials['UJI-MAT-01'], stock_line_id: stock.lineIds['UJI-MAT-01'],
      count_line_id: count.lineIds['UJI-MAT-01'], status: 'DISCREPANCY', variance: '-10.000000',
    });
    expect(byMaterial[materials['UJI-MAT-02']]).toEqual({
      material_id: materials['UJI-MAT-02'], stock_line_id: stock.lineIds['UJI-MAT-02'],
      count_line_id: count.lineIds['UJI-MAT-02'], status: 'NOT_COUNTED', variance: null,
    });

    const detail = await request(app).get(`/api/v1/inventory/reconciliations/${runId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.rule_version).toBe(ruleVersion);
    expect(detail.body.data.lines).toHaveLength(2);
  }, 30_000);

  it('run kedua dengan input berbeda tidak mengubah run pertama; daftar dan detail menampilkan keduanya', async () => {
    const count = await countSession([
      { material: 'UJI-MAT-01', uom: 'KG', system: '', counted: true, physical: '10.000000' },
    ]);
    const firstStock = await stockSnapshot([
      { material: 'UJI-MAT-01', uom: 'KG', system: '10.000000', counted: true, physical: null },
    ]);
    const secondStock = await stockSnapshot([
      { material: 'UJI-MAT-01', uom: 'KG', system: '12.500000', counted: true, physical: null },
    ]);

    const first = await createRun(firstStock.id, count.id);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const firstRunId = first.body.data.run_id as string;
    const firstBefore = await storedRun(firstRunId);
    const firstDetailBefore = await request(app).get(`/api/v1/inventory/reconciliations/${firstRunId}`);
    expect(firstBefore.lines).toEqual([expect.objectContaining({ status: 'MATCHED', variance: '0.000000' })]);

    const second = await createRun(secondStock.id, count.id);
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const secondRunId = second.body.data.run_id as string;
    expect(secondRunId).not.toBe(firstRunId);

    expect(await storedRun(firstRunId)).toEqual(firstBefore);
    const firstDetailAfter = await request(app).get(`/api/v1/inventory/reconciliations/${firstRunId}`);
    expect(firstDetailAfter.body.data).toEqual(firstDetailBefore.body.data);
    expect((await storedRun(secondRunId)).lines).toEqual([
      expect.objectContaining({ stock_line_id: secondStock.lineIds['UJI-MAT-01'], status: 'DISCREPANCY', variance: '-2.500000' }),
    ]);

    const list = await request(app).get('/api/v1/inventory/reconciliations')
      .query({ warehouse_id: warehouseId, mode: 'UJI', limit: 20 });
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const ids = (list.body.data.items as Array<{ id: string }>).map((item) => item.id);
    expect(ids).toContain(firstRunId);
    expect(ids).toContain(secondRunId);
    expect(ids.indexOf(secondRunId)).toBeLessThan(ids.indexOf(firstRunId));
    expect(list.body.data.items.find((item: { id: string }) => item.id === firstRunId)).toMatchObject({
      stock_snapshot_id: firstStock.id, count_session_id: count.id, rule_version: firstBefore.header.rule_version,
    });
    expect(list.body.data).toMatchObject({ data_status: 'UJI', contract_status: 'PROPOSED' });
  }, 30_000);
});
