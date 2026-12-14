import express, { type Application, type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { UserRole } from '@siris/contracts';
import { correlationIdMiddleware } from '../middleware/correlation-id.js';
import { errorHandler } from '../middleware/error-handler.js';
import { createMetricsRouter } from '../modules/metrics/metrics.routes.js';
import { readInventoryMetricsFixture, readSupplierMetricsFixture } from '../modules/metrics/uji-fixture.js';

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
    loadRunSummaries: async () => {
      const fixture = readInventoryMetricsFixture();
      const runs = fixture.runs.map((run) => ({
        run_id: run.run_id,
        warehouse_id: WAREHOUSE,
        mode: 'UJI' as const,
        cutoff_id: run.cutoff_id,
        rule_version: run.rule_version,
        state: 'COMMITTED' as const,
        commit_order: BigInt(run.run_id.length),
      }));
      return { runs, source_status: 'DB_DOMAIN' };
    },
    loadRunLines: async (runId) => {
      const fixture = readInventoryMetricsFixture();
      const run = fixture.runs.find((item) => item.run_id === runId);
      return run ? run.lines : [];
    },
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

  it('menolak query tanpa warehouse_id yang sah', async () => {
    const response = await request(buildApp('MANAGEMENT'))
      .get('/api/v1/inbound/metrics')
      .query({ warehouse_id: 'not-a-uuid' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_METRICS_QUERY');
  });
});

describe('UC-14 GET /api/v1/inventory/metrics', () => {
  it('menghitung I-VAR per pasangan valid tanpa menggabungkan run', async () => {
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
    expect(data.groups).toBeDefined();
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
