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
  const basis = { type: 'UJI_ALIGNED_ON_HAND', scenario_ref: 'scenario', population_ref: 'materials',
    effective_at: '2026-12-12T12:00:00Z' };
  const client = {
    release: () => undefined,
    query: async (sql: string) => {
      if (sql.includes('UNION ALL')) {
        const source = { cutoff_id: CUTOFF_ID, created_by: 'test-account', ambiguous_grain: false };
        return { rows: withDomainRows ? [
          { ...source, id: SNAPSHOT_ID, batch_id: SNAPSHOT_ID, kind: 'STOCK',
            metadata: { inventory_basis: { ...basis, revision: 'stock' } } },
          { ...source, id: COUNT_ID, batch_id: COUNT_ID, kind: 'COUNT',
            metadata: { inventory_basis: { ...basis, revision: 'count', stock_revision: 'stock' } } },
        ] : [] };
      }
      if (sql.includes('FROM cutoff_contexts')) {
        return { rows: [{ cutoff_id: CUTOFF_ID, cutoff_date: '2026-12-12', cutoff_time: '19:00:00', cutoff_status: 'SIMULATED' }] };
      }
      if (sql.includes('FROM stock_lines')) {
        return { rows: [
          { id: 'stock-line-1', material_id: MATERIALS.get('UJI-MAT-01'), uom: 'KG', system_quantity: '10.000000' },
          { id: 'stock-line-2', material_id: MATERIALS.get('UJI-MAT-02'), uom: 'L', system_quantity: '7.250000' },
        ] };
      }
      if (sql.includes('FROM count_lines')) {
        return { rows: [
          { id: 'count-line-1', material_id: MATERIALS.get('UJI-MAT-01'), uom: 'KG', is_counted: true, physical_quantity: '0.000000' },
          { id: 'count-line-2', material_id: MATERIALS.get('UJI-MAT-02'), uom: 'L', is_counted: false, physical_quantity: null },
        ] };
      }
      return { rows: [] };
    },
  };
  return { query: client.query, connect: async () => client };
}

function buildApp(
  role: UserRole,
  warehouseIds: readonly string[] = [WAREHOUSE],
  withDomainRows = true,
): Application {
  const app = express();
  app.use(correlationIdMiddleware);
  app.use(express.json());
  app.use('/api/v1', createReconciliationRouter({
    authenticate: authenticateAs(role, warehouseIds),
    csrf: (_req, _res, next) => next(),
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
      rule_version: 'uji-engine/4',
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
    const response = await request(buildApp('WAREHOUSE', [WAREHOUSE], false))
      .get('/api/v1/inventory/reconciliation')
      .query({ warehouse_id: WAREHOUSE });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toMatchObject({
      ok: false, code: 'NO_COMPLETE_PAIR', source_status: 'UJI_DOMAIN', contract_status: 'CANDIDATE', lines: [],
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
    const response = await request(buildApp('WAREHOUSE', ['00000000-0000-4000-8000-0000000000ff']))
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
