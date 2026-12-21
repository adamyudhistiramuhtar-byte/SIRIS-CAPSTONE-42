import { randomUUID } from 'node:crypto';
import express, { type RequestHandler } from 'express';
import { createMetricsRouter } from '../../apps/api/src/modules/metrics/metrics.routes.js';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createReconciliationRouter } from '../../apps/api/src/modules/reconciliation/reconciliation.routes.js';
import { createInventoryRouter } from '../../apps/api/src/modules/inventory/inventory.routes.js';
import { correlationIdMiddleware } from '../../apps/api/src/middleware/correlation-id.js';
import { errorHandler } from '../../apps/api/src/middleware/error-handler.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';
import { withTransaction } from '../../apps/api/src/shared/db/transaction.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const date = '2026-12-12';
const basis = { type: 'UJI_ALIGNED_ON_HAND', scenario_ref: 'same-state', population_ref: 'material',
  effective_at: date + 'T01:00:00Z' };
type Basis = typeof basis & { revision: string; stock_revision?: string; supersedes_revision?: string };

async function setup() {
  const pool = getDbPool();
  const tag = randomUUID().slice(0, 8);
  const { rows: [actor] } = await pool.query<{ id: string }>('SELECT id::text FROM users WHERE username=$1',
    [process.env.SIRIS_UJI_WAREHOUSE_USERNAME]);
  const { rows: [warehouse] } = await pool.query<{ id: string }>(
    'INSERT INTO warehouses(code,name,is_active) VALUES($1,$1,TRUE) RETURNING id::text', ['WHD-' + tag],
  );
  await pool.query('INSERT INTO user_warehouses(user_id,warehouse_id) VALUES($1,$2)', [actor.id, warehouse.id]);
  const { rows: [material] } = await pool.query<{ id: string }>("SELECT id::text FROM materials WHERE mode='UJI' ORDER BY code LIMIT 1");
  async function cutoff(cutoffDate = date, mode = 'UJI') {
    const { rows: [row] } = await pool.query<{ id: string }>(
      "INSERT INTO cutoff_contexts(warehouse_id,cutoff_date,cutoff_time,mode,status) VALUES($1,$2,'08:00:00',$3,'SIMULATED') RETURNING id::text",
      [warehouse.id, cutoffDate, mode],
    );
    return row.id;
  }
  const cutoffId = await cutoff();
  async function source(kind: 'STOCK' | 'COUNT', manifest: Basis | null, quantity = kind === 'STOCK' ? '100' : '95',
                        cutoffKey = cutoffId, mode = 'UJI') {
    return withTransaction(pool, 'READ COMMITTED', async (client) => {
      const { rows: [batch] } = await client.query<{ id: string }>(
        `INSERT INTO import_batches(warehouse_id,kind,mode,status,file_name,file_size_bytes,row_count,created_by,cutoff_id,metadata)
         VALUES ($1,$2,$3,'STAGED','simulated.csv',16,1,$4,$5,$6::jsonb) RETURNING id::text`,
        [warehouse.id, kind, mode, actor.id, cutoffKey, JSON.stringify(manifest ? { inventory_basis: manifest } : {})],
      );
      const table = kind === 'STOCK' ? 'stock_snapshots' : 'count_sessions';
      const { rows: [input] } = await client.query<{ id: string }>(
        `INSERT INTO ${table}(batch_id,cutoff_id) VALUES($1,$2) RETURNING id::text`, [batch.id, cutoffKey],
      );
      if (mode === 'UJI') {
        const { rows: [row] } = await client.query<{ id: string }>(
          "INSERT INTO staging_rows(batch_id,row_number,raw_payload,validation_status) VALUES($1,1,'{}','VALID') RETURNING id::text",
          [batch.id],
        );
        if (kind === 'STOCK') await client.query(
          "INSERT INTO stock_lines(snapshot_id,material_id,uom,system_quantity,source_row_id) VALUES($1,$2,'KG',$3,$4)",
          [input.id, material.id, quantity, row.id],
        );
        else await client.query(
          "INSERT INTO count_lines(session_id,material_id,uom,is_counted,physical_quantity,source_row_id) VALUES($1,$2,'KG',TRUE,$3,$4)",
          [input.id, material.id, quantity, row.id],
        );
      }
      await client.query("UPDATE import_batches SET status='COMMITTED' WHERE id=$1", [batch.id]);
      return { id: input.id, batchId: batch.id };
    });
  }
  const app = express();
  app.use(correlationIdMiddleware);
  app.use(express.json());
  const authenticate: RequestHandler = (req, _res, next) => {
    req.authContext = { sessionId: 'pg-test', csrfHash: 'test', expiresAt: new Date(Date.now() + 3_600_000),
      actor: { accountId: actor.id, username: 'warehouse', displayName: 'UJI', role: 'WAREHOUSE',
        warehouses: [{ id: warehouse.id, code: 'WHD', name: 'UJI' }] } };
    next();
  };
  app.use('/api/v1', createReconciliationRouter({
    authenticate, csrf: (_req, _res, next) => next(), getPool: getDbPool,
  }));
  app.use('/api/v1', createMetricsRouter({ authenticate }));
  app.use('/api/v1', createInventoryRouter({ authenticate, getPool: getDbPool }));
  app.use(errorHandler);
  function preview(pair?: { stock_snapshot_id: string; count_session_id: string }, cutoffFilter?: string) {
    return request(app).get('/api/v1/inventory/reconciliation').query({
      warehouse_id: warehouse.id, ...pair, ...(cutoffFilter ? { cutoff_id: cutoffFilter } : {}),
    });
  }
  function post(pair: { stock_snapshot_id: string; count_session_id: string }, pairFingerprint?: string, key = randomUUID()) {
    return request(app).post('/api/v1/inventory/reconciliations').set('Idempotency-Key', key)
      .send({ ...pair, pair_fingerprint: pairFingerprint });
  }
  async function compatible() {
    const stock = await source('STOCK', { ...basis, revision: 'S1' });
    const count = await source('COUNT', { ...basis, revision: 'C1', stock_revision: 'S1' });
    return { stock, count, pair: { stock_snapshot_id: stock.id, count_session_id: count.id } };
  }
  function metrics(filters: Record<string, string> = {}) {
    return request(app).get('/api/v1/inventory/metrics').query({ warehouse_id: warehouse.id, ...filters });
  }
  return { app, pool, warehouse, cutoffId, cutoff, source, compatible, preview, post, material, metrics };
}

describe.skipIf(!enabled)('UC-12/13 canonical pair dan run immutable pada PostgreSQL', () => {
  afterAll(closeDbPool);

  it('membaca STOCK dan COUNT scoped serta memakai fallback yang terlabel untuk cutoff lama', async () => {
    const ctx = await setup();
    const { stock, count, pair } = await ctx.compatible();
    const newer = await ctx.cutoff('2026-12-13');
    const stockNewer = await ctx.source('STOCK', { ...basis, revision: 'S2', effective_at: '2026-12-13T01:00:00Z' }, '110', newer);
    const snapshots = await request(ctx.app).get('/api/v1/inventory/snapshots')
      .query({ warehouse_id: ctx.warehouse.id });
    expect(snapshots.status).toBe(200);
    expect(snapshots.body.data.items).toHaveLength(2);
    expect(snapshots.body.data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: stock.id, lines: [expect.objectContaining({ system_quantity: '100.000000' })] }),
      expect.objectContaining({ id: stockNewer.id, lines: [expect.objectContaining({ system_quantity: '110.000000' })] }),
    ]));
    const response = await ctx.preview();
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toMatchObject({
      ok: true, data_status: 'UJI', contract_status: 'CANDIDATE', source_status: 'UJI_DOMAIN',
      ...pair, stock_batch_id: stock.batchId, count_batch_id: count.batchId,
      warehouse_id: ctx.warehouse.id, cutoff_id: ctx.cutoffId, fallback: true,
      latest_cutoff_date: '2026-12-13', latest_cutoff_status: 'INCOMPLETE',
      lines: [{ material_id: ctx.material.id, status: 'DISCREPANCY', variance: '-5.000000',
        stock_source_row_id: expect.any(String), count_source_row_id: expect.any(String) }],
      summary: { by_uom: [{ uom: 'KG', signed_net: '-5.000000', absolute: '5.000000' }] },
    });
    const explicit = await ctx.preview(undefined, newer);
    expect(explicit.body.data).toMatchObject({ ok: false, code: 'NO_COMPLETE_PAIR', cutoff_id: newer, lines: [] });
  });

  it('tidak menghitung basis tak terbukti, timestamp berbeda, cutoff berbeda, mode berbeda atau pasangan ambigu', async () => {
    const ctx = await setup();
    const stock = await ctx.source('STOCK', { ...basis, revision: 'S1' });
    const legacy = await ctx.source('COUNT', null);
    expect((await ctx.preview()).body.data).toMatchObject({ ok: false, code: 'INELIGIBLE_BASIS', lines: [] });
    const differentTime = await ctx.source('COUNT', { ...basis, revision: 'C0', stock_revision: 'S1',
      effective_at: date + 'T05:00:00Z' });
    const select = (count: { id: string }) => ctx.preview({ stock_snapshot_id: stock.id, count_session_id: count.id });
    expect((await select(legacy)).body.data.code).toBe('INELIGIBLE_BASIS');
    expect((await select(differentTime)).body.data.code).toBe('INELIGIBLE_BASIS');
    const actual = await ctx.source('COUNT', null, '95', await ctx.cutoff(date, 'ACTUAL'), 'ACTUAL');
    expect((await select(actual)).status).toBe(404);
    const otherCutoff = await ctx.source('COUNT', { ...basis, revision: 'C0', stock_revision: 'S1' }, '95', await ctx.cutoff());
    expect((await select(otherCutoff)).body.data.code).toBe('CUTOFF_MISMATCH');
    for (const revision of ['C1', 'C2']) {
      await ctx.source('COUNT', { ...basis, revision, stock_revision: 'S1' });
    }
    expect((await ctx.preview()).body.data).toMatchObject({ ok: false, code: 'AMBIGUOUS_PAIR', lines: [] });
    const ambiguous = await ctx.metrics({ cutoff_ids: ctx.cutoffId });
    expect(ambiguous.status, JSON.stringify(ambiguous.body)).toBe(200);
    expect(ambiguous.body.data).toMatchObject({ cutoff_groups: [{ status: 'AMBIGUOUS_PAIR', latest_run_id: null }],
      summary: { i_var: { value: null }, i_exact: { value: null }, i_repeat: { value: null } } });
  });

  it('menjaga explicit pair dan historial setelah revisi baru, serialisasi key berbeda, replay, scope dan pagination', async () => {
    const ctx = await setup();
    const { stock, pair } = await ctx.compatible();
    const fingerprint = (await ctx.preview(pair)).body.data.pair_fingerprint;
    expect((await ctx.post(pair)).body.error.code).toBe('PAIR_PREVIEW_REQUIRED');
    const newStock = await ctx.source('STOCK', { ...basis, revision: 'S2' }, '110');
    const newCount = await ctx.source('COUNT', { ...basis, revision: 'C2', stock_revision: 'S2' }, '105');
    const newPair = { stock_snapshot_id: newStock.id, count_session_id: newCount.id };
    const key = randomUUID();
    const results = await Promise.all([ctx.post(pair, fingerprint, key), ctx.post(pair, fingerprint)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    const run = results[0].body.data.run_id;
    expect(results[1].body.data.run_id).toBe(run);
    expect((await ctx.post(pair, fingerprint, key)).body.data).toMatchObject({ run_id: run, replayed: true });
    const newRun = await ctx.post(newPair, (await ctx.preview(newPair)).body.data.pair_fingerprint);
    expect(newRun.status, JSON.stringify(newRun.body)).toBe(201);
    const first = await request(ctx.app).get('/api/v1/inventory/reconciliations').query({ warehouse_id: ctx.warehouse.id, limit: 1 });
    const second = await request(ctx.app).get('/api/v1/inventory/reconciliations')
      .query({ warehouse_id: ctx.warehouse.id, limit: 1, cursor: first.body.data.next_cursor });
    expect(first.body.data.items[0]).toMatchObject({ id: newRun.body.data.run_id, ordering_status: 'COMMIT_ORDER' });
    expect(second.body.data.items[0]).toMatchObject({ id: run, stock_batch_id: stock.batchId, cutoff_date: date });
    const historical = await request(ctx.app).get('/api/v1/inventory/reconciliations/' + run);
    expect(historical.body.data).toMatchObject({
      pair_fingerprint: fingerprint, source_revision_status: 'PINNED_UJI_REVISIONS', cutoff_time: '08:00:00',
      lines: [{ system_quantity: '100.000000', physical_quantity: '95.000000', variance: '-5.000000' }],
    });
    expect((await request(ctx.app).get('/api/v1/inventory/reconciliations/' + run).query({ mode: 'ACTUAL' })).status).toBe(422);
    await expect(ctx.pool.query('UPDATE stock_lines SET system_quantity=0 WHERE snapshot_id=$1', [stock.id]))
      .rejects.toMatchObject({ code: '55000' });
    await expect(ctx.pool.query('UPDATE reconciliation_runs SET rule_version=$2 WHERE id=$1', [run, 'other']))
      .rejects.toMatchObject({ code: '55000' });
    await expect(ctx.pool.query('DELETE FROM reconciliation_lines WHERE run_id=$1', [run]))
      .rejects.toMatchObject({ code: '55000' });
  });

  it('menandai run lama saat deklarasi revisi mengganti sumber dan menolak fork revisi', async () => {
    const ctx = await setup();
    const { pair } = await ctx.compatible();
    const original = (await ctx.preview(pair)).body.data.pair_fingerprint;
    const saved = await ctx.post(pair, original);
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const newStock = await ctx.source('STOCK', { ...basis, revision: 'S2', supersedes_revision: 'S1' }, '105');
    expect((await ctx.preview()).body.data.code).toBe('INELIGIBLE_BASIS');
    const newCount = await ctx.source('COUNT', { ...basis, revision: 'C2', stock_revision: 'S2',
      supersedes_revision: 'C1' }, '100');
    expect((await ctx.preview()).body.data).toMatchObject({ ok: true,
      stock_snapshot_id: newStock.id, count_session_id: newCount.id });
    expect((await ctx.preview(pair)).body.data.pair_fingerprint).toBe(original);
    const beforeReplacementRun = await ctx.metrics({ cutoff_ids: ctx.cutoffId });
    expect(beforeReplacementRun.body.data).toMatchObject({ cutoff_groups: [{ status: 'NO_COMMITTED_RUN', latest_run_id: null }],
      run_history: [expect.objectContaining({ run_id: saved.body.data.run_id, selected_for_metrics: false })] });
    const newPair = { stock_snapshot_id: newStock.id, count_session_id: newCount.id };
    const newerRun = await ctx.post(newPair, (await ctx.preview(newPair)).body.data.pair_fingerprint);
    const currentMetrics = await ctx.metrics({ cutoff_ids: ctx.cutoffId });
    expect(currentMetrics.body.data).toMatchObject({
      cutoff_groups: [{ status: 'OK', latest_run_id: newerRun.body.data.run_id }],
      summary: { i_repeat: { insufficient_data: true, value: null }, i_var: { value: [{ uom: 'KG', signed_net: '-5.000000' }] } },
    });
    const history = await request(ctx.app).get('/api/v1/inventory/reconciliations/' + saved.body.data.run_id);
    expect(history.body.data).toMatchObject({ source_revision_status: 'SUPERSEDED_SOURCE', pair_fingerprint: original,
      lines: [{ system_quantity: '100.000000', physical_quantity: '95.000000', variance: '-5.000000' }] });
    await expect(ctx.source('STOCK', { ...basis, revision: 'S3', supersedes_revision: 'S1' }, '200'))
      .rejects.toMatchObject({ code: '23505' });
  });

  it('menghitung repeat hanya dari material dan UOM sama pada dua cutoff eligible yang berbeda', async () => {
    const ctx = await setup();
    const { pair } = await ctx.compatible();
    const original = await ctx.post(pair, (await ctx.preview(pair)).body.data.pair_fingerprint);
    expect(original.status, JSON.stringify(original.body)).toBe(201);
    const nextDate = '2026-12-13';
    const next = await ctx.cutoff(nextDate);
    const nextBasis = { ...basis, effective_at: nextDate + 'T01:00:00Z' };
    const stock = await ctx.source('STOCK', { ...nextBasis, revision: 'S2' }, '102', next);
    const count = await ctx.source('COUNT', { ...nextBasis, revision: 'C2', stock_revision: 'S2' }, '107', next);
    const secondPair = { stock_snapshot_id: stock.id, count_session_id: count.id };
    const second = await ctx.post(secondPair, (await ctx.preview(secondPair)).body.data.pair_fingerprint);
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const result = await ctx.metrics({ date_from: date, date_to: nextDate });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body.data.summary).toMatchObject({
      i_var: { value: [{ uom: 'KG', signed_net: '0.000000', absolute: '10.000000', variance_count: 2 }] },
      i_repeat: { value: 1, eligible_cutoffs: 2, items: [{ material_id: ctx.material.id, uom: 'KG' }] },
    });
    const prior = await ctx.metrics({ date_to: date, as_of: date });
    expect(prior.body.data.summary.i_repeat).toMatchObject({ value: null, insufficient_data: true });
    const actual = await ctx.metrics({ mode: 'ACTUAL' });
    expect(actual.body.error.code).toBe('SOURCE_NOT_AVAILABLE');
  });

  it('menolak fingerprint stale ketika basis cutoff berubah dan rollback jika penulisan line gagal setelah header', async () => {
    const ctx = await setup();
    const { pair } = await ctx.compatible();
    const original = (await ctx.preview(pair)).body.data.pair_fingerprint;
    await ctx.pool.query("UPDATE cutoff_contexts SET cutoff_time='08:30:00' WHERE id=$1", [ctx.cutoffId]);
    expect((await ctx.post(pair, original)).body.error.code).toBe('PAIR_STALE');
    const current = (await ctx.preview(pair)).body.data.pair_fingerprint;
    expect(current).not.toBe(original);

    const owner = new Pool({ connectionString: process.env.DATABASE_MIGRATION_URL });
    const tag = 'test_recon_' + randomUUID().replaceAll('-', '');
    const key = randomUUID();
    const trigger = `CREATE FUNCTION ${tag}() RETURNS TRIGGER LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM reconciliation_runs WHERE id=NEW.run_id AND stock_snapshot_id='${pair.stock_snapshot_id}') THEN
          RAISE EXCEPTION 'simulated line write failure' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER ${tag} BEFORE INSERT ON reconciliation_lines FOR EACH ROW EXECUTE FUNCTION ${tag}()`;
    try {
      await owner.query(trigger);
      expect((await ctx.post(pair, current, key)).status).toBe(500);
      const { rows: [absent] } = await ctx.pool.query(
        `SELECT EXISTS (SELECT 1 FROM reconciliation_runs WHERE stock_snapshot_id=$1) AS run,
                EXISTS (SELECT 1 FROM idempotency_records WHERE idempotency_key=$2
                   AND action_type='reconciliation.create') AS recorded,
                EXISTS (SELECT 1 FROM audit_events WHERE warehouse_id=$3
                   AND action='reconciliation.create' AND outcome='SUCCESS') AS audited`, [pair.stock_snapshot_id, key, ctx.warehouse.id],
      );
      expect(absent).toEqual({ run: false, recorded: false, audited: false });
    } finally {
      await owner.query(`DROP TRIGGER IF EXISTS ${tag} ON reconciliation_lines; DROP FUNCTION IF EXISTS ${tag}()`);
      await owner.end();
    }
    const saved = await ctx.post(pair, current, key);
    expect(saved.status).toBe(201);
    const { rows: [foreign] } = await ctx.pool.query<{ id: string }>(
      'INSERT INTO warehouses(code,name) VALUES($1,$1) RETURNING id::text', ['F-' + randomUUID().slice(0, 8)],
    );
    await ctx.pool.query("UPDATE cutoff_contexts SET warehouse_id=$2,cutoff_time='20:00' WHERE id=$1", [ctx.cutoffId, foreign.id]);
    const history = await request(ctx.app).get('/api/v1/inventory/reconciliations/' + saved.body.data.run_id);
    expect(history.body.data).toMatchObject({ cutoff_id: null, cutoff_time: '08:30:00', source_revision_status: 'CUTOFF_CHANGED' });
  });
});
