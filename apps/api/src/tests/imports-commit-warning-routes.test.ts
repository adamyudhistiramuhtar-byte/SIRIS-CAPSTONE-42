import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { correlationIdMiddleware } from '../middleware/correlation-id.js';
import { errorHandler } from '../middleware/error-handler.js';
import { createImportsRouter } from '../modules/imports/imports.routes.js';

const WAREHOUSE = '10000000-0000-4000-8000-000000000001';
const BATCH = '30000000-0000-4000-8000-000000000001';
const CUTOFF = '20000000-0000-4000-8000-000000000001';
const WARNING_KEY = 'warn_0123456789abcdef';

/**
 * Batch STOCK dengan satu warning dan cutoff berstatus VERIFIED. Pemeriksaan cutoff
 * berada tepat sesudah pemeriksaan warning, sehingga CUTOFF_UNVERIFIED menandakan
 * gerbang warning sudah dilewati tanpa perlu menjalankan writer domain.
 */
function commitWith(acknowledged: string[]) {
  const query = async (sql: string) => {
    if (sql.includes('FROM import_batches')) {
      return { rowCount: 1, rows: [{
        batch_id: BATCH, kind: 'STOCK', warehouse_id: WAREHOUSE, mode: 'UJI', status: 'VALIDATED',
        preview_state: 'VALID', preview_fingerprint: 'fp-1', preview_expires_at: '2099-12-31T23:59:59.000Z',
        cutoff_id: CUTOFF, row_count: 0,
      }] };
    }
    if (sql.includes('FROM idempotency_records')) return { rowCount: 0, rows: [] };
    if (sql.includes('<= CURRENT_TIMESTAMP AS expired')) return { rowCount: 1, rows: [{ expired: false }] };
    if (sql.includes('FROM validation_issues')) return { rowCount: 1, rows: [{ issue_key: WARNING_KEY }] };
    if (sql.includes('FROM cutoff_contexts')) {
      return { rowCount: 1, rows: [{ id: CUTOFF, warehouse_id: WAREHOUSE, mode: 'UJI', status: 'VERIFIED' }] };
    }
    return { rowCount: 1, rows: [{}] };
  };
  const pool = { query, connect: async () => ({ query, release: () => undefined }) };
  const app = express();
  app.use(correlationIdMiddleware);
  app.use(express.json());
  app.use(createImportsRouter({
    getPool: () => pool as never,
    maxBytes: 1024,
    previewTtlSeconds: 60,
    authenticate: (req, _res, next) => {
      req.authContext = { actor: {
        accountId: 'u-1', username: 'uji_warehouse', displayName: 'Warehouse UJI', role: 'WAREHOUSE',
        warehouses: [{ id: WAREHOUSE, code: 'WH-01', name: 'Gudang UJI' }],
      } } as never;
      next();
    },
    csrf: (_req, _res, next) => next(),
  }));
  app.use(errorHandler);
  return request(app).post(`/imports/${BATCH}/commit`)
    .set('Idempotency-Key', '11111111-1111-4111-8111-111111111111')
    .send({ preview_fingerprint: 'fp-1', acknowledged_warnings: acknowledged });
}

describe('POST /imports/:batchId/commit: persetujuan warning', () => {
  it('body lama dengan id palsu menghasilkan 409 WARNING_ACKNOWLEDGEMENT_OPEN', async () => {
    const response = await commitWith(['bebas']);
    expect(response.status, JSON.stringify(response.body)).toBe(409);
    expect(response.body.error.code).toBe('WARNING_ACKNOWLEDGEMENT_OPEN');
  });

  it('id warning yang benar diteruskan dan melewati gerbang warning', async () => {
    const response = await commitWith([WARNING_KEY]);
    expect(response.status, JSON.stringify(response.body)).toBe(422);
    expect(response.body.error.code).toBe('CUTOFF_UNVERIFIED');
  });
});
