import express, { type Application, type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { UserRole } from '@siris/contracts';
import { correlationIdMiddleware } from '../middleware/correlation-id.js';
import { errorHandler } from '../middleware/error-handler.js';
import { createReconciliationRouter } from '../modules/reconciliation/reconciliation.routes.js';

const WAREHOUSE = '00000000-0000-4000-8000-000000000001';
const MATERIALS = new Map<string, string>([
  ['UJI-MAT-01', '20000000-0000-4000-8000-000000000001'],
  ['UJI-MAT-02', '20000000-0000-4000-8000-000000000002'],
  ['UJI-MAT-03', '20000000-0000-4000-8000-000000000003'],
]);

function authenticateAs(role: UserRole, warehouseIds: readonly string[]): RequestHandler {
  return (req, _res, next) => {
    req.authContext = {
      sessionId: 'test-session',
      csrfHash: 'test-csrf',
      expiresAt: new Date(Date.now() + 3_600_000),
      actor: {
        accountId: 'test-account',
        username: 'test-user',
        displayName: 'Test User',
        role,
        warehouses: warehouseIds.map((id) => ({ id, code: id, name: id })),
      },
    };
    next();
  };
}

const SNAPSHOT_ID = '00000000-0000-4000-8000-000000000021';
const COUNT_ID = '00000000-0000-4000-8000-000000000022';
const CUTOFF_ID = '00000000-0000-4000-8000-000000000002';

function fakePool(withDomainRows = true) {
  return {
    query: async (sql: string) => {
      if (sql.includes('FROM stock_snapshots')) {
        return { rows: withDomainRows ? [{ id: SNAPSHOT_ID, cutoff_id: CUTOFF_ID }] : [] };
      }
      if (sql.includes('FROM count_sessions')) {
        return { rows: withDomainRows ? [{ id: COUNT_ID, cutoff_id: CUTOFF_ID }] : [] };
      }
      if (sql.includes('FROM stock_lines')) {
        return { rows: withDomainRows ? [
          { id: 'stock-line-1', material_id: MATERIALS.get('UJI-MAT-01'), uom: 'KG', system_quantity: '10.000000' },
          { id: 'stock-line-2', material_id: MATERIALS.get('UJI-MAT-02'), uom: 'L', system_quantity: '7.250000' },
        ] : [] };
      }
      if (sql.includes('FROM count_lines')) {
        return { rows: withDomainRows ? [
          { id: 'count-line-1', material_id: MATERIALS.get('UJI-MAT-01'), uom: 'KG', is_counted: true, physical_quantity: '0.000000' },
          { id: 'count-line-2', material_id: MATERIALS.get('UJI-MAT-02'), uom: 'L', is_counted: false, physical_quantity: null },
        ] : [] };
      }
      return { rows: [] };
    },
  };
}

function buildApp(
  role: UserRole,
  _resolveMaterialIds: (codes: readonly string[]) => Promise<Map<string, string>> = async () => MATERIALS,
  warehouseIds: readonly string[] = [WAREHOUSE],
  withDomainRows = true,
): Application {
  const app = express();
  app.use(correlationIdMiddleware);
  app.use(express.json());
  app.use('/api/v1', createReconciliationRouter({
    authenticate: authenticateAs(role, warehouseIds),
    csrf: (_req, _res, next) => next(),
    resolveMaterialIds: _resolveMaterialIds,
    getPool: () => fakePool(withDomainRows) as never,
  }));
  app.use(errorHandler);
  return app;
}

describe('UC-12 GET /api/v1/inventory/reconciliation', () => {
  it('membandingkan baris domain STOCK dan COUNT dari tabel, bukan fixture', async () => {
    const response = await request(buildApp('WAREHOUSE'))
      .get('/api/v1/inventory/reconciliation')
      .query({ warehouse_id: WAREHOUSE });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const data = response.body.data;
    expect(data).toMatchObject({
      ok: true,
      data_status: 'UJI',
      contract_status: 'CANDIDATE',
      source_status: 'UJI_DOMAIN',
      rule_version: 'uji-engine/proposed-0.1',
    });
    expect(data.lines).toHaveLength(2);
    expect(data.lines[0]).toMatchObject({
      material_id: MATERIALS.get('UJI-MAT-01'),
      status: 'DISCREPANCY',
      variance: '-10.000000',
    });
    expect(data.lines[1]).toMatchObject({
      material_id: MATERIALS.get('UJI-MAT-02'),
      status: 'NOT_COUNTED',
      variance: null,
    });
  });

  it('fail-closed: tidak menyajikan data fixture ketika belum ada baris domain', async () => {
    const response = await request(buildApp('WAREHOUSE', undefined, [WAREHOUSE], false))
      .get('/api/v1/inventory/reconciliation')
      .query({ warehouse_id: WAREHOUSE });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toMatchObject({
      ok: true, source_status: 'UJI_DOMAIN', contract_status: 'CANDIDATE', lines: [],
    });
    expect(response.body.data.cutoff_id).toBeNull();
  });

  it('menolak role yang tidak berhak atas UC-12', async () => {
    const response = await request(buildApp('PURCHASING'))
      .get('/api/v1/inventory/reconciliation')
      .query({ warehouse_id: WAREHOUSE });
    expect(response.status).toBe(403);
  });

  it('menolak gudang di luar assignment sesi', async () => {
    const response = await request(buildApp('WAREHOUSE', async () => MATERIALS, ['00000000-0000-4000-8000-0000000000ff']))
      .get('/api/v1/inventory/reconciliation')
      .query({ warehouse_id: WAREHOUSE });
    expect(response.status).toBe(403);
  });
});

describe('UC-12/UC-13 kontrak run rekonsiliasi tersimpan', () => {
  const snapshot = '00000000-0000-4000-8000-000000000011';
  const count = '00000000-0000-4000-8000-000000000012';

  it('mewajibkan Idempotency-Key dan body yang valid untuk membuat run', async () => {
    const app = buildApp('WAREHOUSE');
    const withoutKey = await request(app)
      .post('/api/v1/inventory/reconciliations')
      .send({ stock_snapshot_id: snapshot, count_session_id: count });
    expect(withoutKey.status).toBe(400);
    expect(withoutKey.body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');

    const invalidBody = await request(app)
      .post('/api/v1/inventory/reconciliations')
      .set('Idempotency-Key', '11111111-1111-4111-8111-111111111111')
      .send({ stock_snapshot_id: 'bukan-uuid' });
    expect(invalidBody.status).toBe(400);
    expect(invalidBody.body.error.code).toBe('INVALID_RECONCILIATION_REQUEST');
  });

  it('menolak filter riwayat dan run id yang tidak valid', async () => {
    const app = buildApp('WAREHOUSE');
    const history = await request(app)
      .get('/api/v1/inventory/reconciliations')
      .query({ warehouse_id: 'bukan-uuid' });
    expect(history.status).toBe(400);

    const detail = await request(app).get('/api/v1/inventory/reconciliations/bukan-uuid');
    expect(detail.status).toBe(400);
    expect(detail.body.error.code).toBe('INVALID_RUN_ID');
  });
});

describe('UC-13 riwayat run rekonsiliasi: daftar dan detail (respons positif)', () => {
  const RUN_NEW = '00000000-0000-4000-8000-000000000031';
  const RUN_OLD = '00000000-0000-4000-8000-000000000032';
  const OTHER_WAREHOUSE = '00000000-0000-4000-8000-0000000000ee';
  const runs = [
    { id: RUN_NEW, stock_snapshot_id: SNAPSHOT_ID, count_session_id: COUNT_ID, rule_version: 'uji-engine/proposed-0.1',
      created_at: new Date('2026-12-15T04:52:34.022Z'), warehouse_id: WAREHOUSE, mode: 'UJI' },
    { id: RUN_OLD, stock_snapshot_id: SNAPSHOT_ID, count_session_id: COUNT_ID, rule_version: 'uji-engine/proposed-0.1',
      created_at: new Date('2026-12-14T03:00:00.000Z'), warehouse_id: WAREHOUSE, mode: 'UJI' },
  ];
  const lines = [
    { material_id: MATERIALS.get('UJI-MAT-01'), status: 'DISCREPANCY', variance: '-10.000000', stock_line_id: 'stock-line-1', count_line_id: 'count-line-1' },
    { material_id: MATERIALS.get('UJI-MAT-02'), status: 'NOT_COUNTED', variance: null, stock_line_id: 'stock-line-2', count_line_id: 'count-line-2' },
  ];

  /** Pool palsu untuk query riwayat; parameter yang dikirim route dicatat agar filter dapat diperiksa. */
  function historyPool(calls: Array<{ sql: string; params: unknown[] }>) {
    return {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM reconciliation_runs rr') && sql.includes('WHERE rr.id = $1')) {
          const run = runs.find((item) => item.id === params[0]);
          return { rows: run ? [run] : [] };
        }
        if (sql.includes('FROM reconciliation_runs rr')) {
          const limit = Number(params[params.length - 1]);
          return { rows: runs.map(({ mode: _m, ...item }) => ({
            ...item, warehouse_code: 'WH-01',
            material_count: 2, variance_count: 1, review_count: 2, total_variance: '-10.000000',
          })).slice(0, limit) };
        }
        if (sql.includes('FROM reconciliation_lines')) return { rows: lines };
        return { rows: [] };
      },
    };
  }

  function historyApp(role: UserRole, warehouseIds: readonly string[], calls: Array<{ sql: string; params: unknown[] }> = []) {
    const app = express();
    app.use(correlationIdMiddleware);
    app.use(express.json());
    app.use('/api/v1', createReconciliationRouter({
      authenticate: authenticateAs(role, warehouseIds),
      csrf: (_req, _res, next) => next(),
      resolveMaterialIds: async () => MATERIALS,
      getPool: () => historyPool(calls) as never,
    }));
    app.use(errorHandler);
    return app;
  }

  it.each(['WAREHOUSE', 'MANAGEMENT'] as const)('%s membaca daftar run UJI terbaru lebih dulu dengan cursor halaman berikutnya', async (role) => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const response = await request(historyApp(role, [WAREHOUSE], calls))
      .get('/api/v1/inventory/reconciliations')
      .query({ warehouse_id: WAREHOUSE, mode: 'UJI', limit: 1 });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toMatchObject({ data_status: 'UJI', contract_status: 'PROPOSED' });
    expect(response.body.data.items).toEqual([{
      id: RUN_NEW, stock_snapshot_id: SNAPSHOT_ID, count_session_id: COUNT_ID,
      rule_version: 'uji-engine/proposed-0.1', created_at: '2026-12-15T04:52:34.022Z',
      warehouse_id: WAREHOUSE, warehouse_code: 'WH-01', status: 'DISCREPANCY',
      material_count: 2, variance_count: 1, review_count: 2, total_variance: '-10.000000',
    }]);
    expect(typeof response.body.data.next_cursor).toBe('string');
    const listCall = calls.find((call) => call.sql.includes('FROM reconciliation_runs rr'));
    expect(listCall?.sql).toContain('ORDER BY rr.created_at DESC, rr.id DESC');
    expect(listCall?.params.slice(0, 2)).toEqual([WAREHOUSE, 'UJI']);
    expect(listCall?.params[listCall.params.length - 1]).toBe(2);
  });

  it('daftar tanpa run berikutnya mengembalikan next_cursor null', async () => {
    const response = await request(historyApp('WAREHOUSE', [WAREHOUSE]))
      .get('/api/v1/inventory/reconciliations')
      .query({ warehouse_id: WAREHOUSE });
    expect(response.status).toBe(200);
    expect(response.body.data.items.map((item: { id: string }) => item.id)).toEqual([RUN_NEW, RUN_OLD]);
    expect(response.body.data.next_cursor).toBeNull();
  });

  it('daftar menolak mode ACTUAL, gudang di luar assignment, dan role tanpa UC-13', async () => {
    const actual = await request(historyApp('WAREHOUSE', [WAREHOUSE]))
      .get('/api/v1/inventory/reconciliations').query({ warehouse_id: WAREHOUSE, mode: 'ACTUAL' });
    expect(actual.status).toBe(422);
    expect(actual.body.error.code).toBe('MODE_NOT_ENABLED');
    const otherWarehouse = await request(historyApp('WAREHOUSE', [OTHER_WAREHOUSE]))
      .get('/api/v1/inventory/reconciliations').query({ warehouse_id: WAREHOUSE });
    expect(otherWarehouse.status).toBe(403);
    const purchasing = await request(historyApp('PURCHASING', [WAREHOUSE]))
      .get('/api/v1/inventory/reconciliations').query({ warehouse_id: WAREHOUSE });
    expect(purchasing.status).toBe(403);
  });

  it.each(['WAREHOUSE', 'MANAGEMENT'] as const)('%s membaca detail run beserta lines yang tertaut', async (role) => {
    const response = await request(historyApp(role, [WAREHOUSE])).get(`/api/v1/inventory/reconciliations/${RUN_NEW}`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toEqual({
      run_id: RUN_NEW, stock_snapshot_id: SNAPSHOT_ID, count_session_id: COUNT_ID,
      rule_version: 'uji-engine/proposed-0.1', created_at: '2026-12-15T04:52:34.022Z',
      lines, next_cursor: null, data_status: 'UJI', contract_status: 'PROPOSED',
    });
  });

  it('detail menolak run di gudang lain (403) dan run yang tidak ada (404)', async () => {
    const otherWarehouse = await request(historyApp('WAREHOUSE', [OTHER_WAREHOUSE]))
      .get(`/api/v1/inventory/reconciliations/${RUN_NEW}`);
    expect(otherWarehouse.status).toBe(403);
    const missing = await request(historyApp('WAREHOUSE', [WAREHOUSE]))
      .get('/api/v1/inventory/reconciliations/00000000-0000-4000-8000-0000000000ff');
    expect(missing.status).toBe(404);
  });
});
