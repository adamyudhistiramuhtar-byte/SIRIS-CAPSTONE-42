import express, { type Application, type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { UserRole } from '@siris/contracts';
import { correlationIdMiddleware } from '../middleware/correlation-id.js';
import { errorHandler } from '../middleware/error-handler.js';
import { createMetricsRouter } from '../modules/metrics/metrics.routes.js';
import { readSupplierMetricsFixture } from '../modules/metrics/uji-fixture.js';

const WAREHOUSE = '00000000-0000-4000-8000-000000000001';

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

function buildApp(role: UserRole, warehouseIds: readonly string[] = [WAREHOUSE]): Application {
  const app = express();
  app.use(correlationIdMiddleware);
  app.use(express.json());
  app.use('/api/v1', createMetricsRouter({
    authenticate: authenticateAs(role, warehouseIds),
    loadSupplierSource: async () => {
      const fixture = readSupplierMetricsFixture();
      return {
        source: {
          data_status: fixture.data_status, inbound: fixture.inbound,
          commitments: fixture.commitments, receipts: fixture.receipts,
        },
        fixture_version: fixture.fixture_version,
        oracle_version: fixture.oracle_version,
        source_status: 'DB_DOMAIN',
      };
    },
    loadInventory: async ({ cutoffIds }) => ({
      cutoffs: (cutoffIds ?? []).map((cutoff_id) => ({ cutoff_id, cutoff_date: '2026-11-20',
        cutoff_time: '19:00:00', cutoff_status: 'SIMULATED' })),
      selection: (cutoffIds ?? []).map((cutoff_id) => ({ cutoff_id, status: 'AMBIGUOUS_PAIR' })),
      longitudinal: [], details: { variance_items: [], excluded_items: [], total: 0, excluded_total: 0 },
      runHistory: [], historyTotal: 0,
    }),
  }));
  app.use(errorHandler);
  return app;
}

describe('UC-08 GET /api/v1/inbound/metrics', () => {
  it('menghitung enam metrik supplier UJI dari fixture yang tersedia', async () => {
    const response = await request(buildApp('PURCHASING'))
      .get('/api/v1/inbound/metrics')
      .query({ warehouse_id: WAREHOUSE });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const data = response.body.data;
    expect(data).toMatchObject({
      contract_status: 'CANDIDATE',
      data_status: 'UJI',
      source_status: 'DB_DOMAIN',
      fixture_version: 'uji-0.1',
    });
    expect(data.metrics.otd_r).toMatchObject({ value: 75, numerator: 3, denominator: 4 });
    expect(data.metrics.otd_c.value).not.toBeNull();
    expect(data.metrics.quantity_mismatch_rate).toMatchObject({ numerator: 2, denominator: 4 });
    expect(Array.isArray(data.s_fill)).toBe(true);
    expect(data.s_fill.length).toBeGreaterThan(0);
    expect(Array.isArray(data.open_decisions)).toBe(true);
    expect(response.body.meta.correlation_id).toBeTruthy();
  });

  it('menolak role yang tidak berhak atas UC-08', async () => {
    const response = await request(buildApp('WAREHOUSE'))
      .get('/api/v1/inbound/metrics')
      .query({ warehouse_id: WAREHOUSE });
    expect(response.status).toBe(403);
  });

  it('menolak gudang di luar assignment sesi', async () => {
    const response = await request(buildApp('PURCHASING', ['00000000-0000-4000-8000-0000000000ff']))
      .get('/api/v1/inbound/metrics')
      .query({ warehouse_id: WAREHOUSE });
    expect(response.status).toBe(403);
  });

  it('menolak ACTUAL tanpa fallback dan periode setelah as_of', async () => {
    const app = buildApp('PURCHASING');
    const requestMetrics = (query: Record<string, string>) => request(app).get('/api/v1/inbound/metrics')
      .query({ warehouse_id: WAREHOUSE, ...query });
    const actual = await requestMetrics({ mode: 'ACTUAL' });
    expect(actual.status).toBe(422);
    expect(actual.body.error.code).toBe('SOURCE_NOT_AVAILABLE');
    const invalid = await requestMetrics({ as_of: '2026-12-12', date_to: '2026-12-13' });
    expect(invalid.status).toBe(400);
  });

  it('menolak query tanpa warehouse_id yang sah', async () => {
    const response = await request(buildApp('MANAGEMENT'))
      .get('/api/v1/inbound/metrics')
      .query({ warehouse_id: 'not-a-uuid' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_METRICS_QUERY');
  });
});

describe('UC-14 GET /api/v1/inventory/metrics', () => {
  it('tidak menghitung inventory KPI dari pasangan ambigu', async () => {
    const response = await request(buildApp('WAREHOUSE'))
      .get('/api/v1/inventory/metrics')
      .query({
        warehouse_id: WAREHOUSE,
        mode: 'UJI',
        rule_version: 'uji-engine/proposed-0.1',
        cutoff_ids: '00000000-0000-4000-8000-0000000000c1',
      });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const data = response.body.data;
    expect(data).toMatchObject({
      data_status: 'UJI',
      contract_status: 'PROPOSED',
      source_status: 'DB_DOMAIN',
    });
    expect(data.groups[0]).toMatchObject({ status: 'AMBIGUOUS_PAIR', latest_run_id: null });
    expect(data.summary).toMatchObject({ i_exact: { value: null, insufficient_data: true },
      i_repeat: { value: null, insufficient_data: true } });
  });

  it('menolak role yang tidak berhak atas UC-14', async () => {
    const response = await request(buildApp('PURCHASING'))
      .get('/api/v1/inventory/metrics')
      .query({
        warehouse_id: WAREHOUSE,
        mode: 'UJI',
        rule_version: 'uji-engine/proposed-0.1',
        cutoff_ids: '00000000-0000-4000-8000-0000000000c1',
      });
    expect(response.status).toBe(403);
  });
});
