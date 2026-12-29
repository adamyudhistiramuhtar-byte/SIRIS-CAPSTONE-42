import type { PoolClient } from 'pg';
import type { PersistedBatch } from './import-staging.repository.js';
import { validateStagedImport } from './import-validation-context.js';
import { describe, expect, it } from 'vitest';
import {
  DOMAIN_COMMIT_WRITERS,
  commitDomainBatch,
  type DomainCommitInput,
  type DomainCommitWriter,
} from './domain-commit.js';
import type { ImportKind } from './staging-contract.js';

const WAREHOUSE = '10000000-0000-4000-8000-000000000001';
const WARNING_HASH = 'a'.repeat(64);
const CUTOFF = '20000000-0000-4000-8000-000000000001';
const KINDS: ImportKind[] = ['EXPECTED', 'COMMITMENT', 'RECEIVING', 'STOCK', 'COUNT'];

function batchRow(kind: ImportKind, overrides: Record<string, unknown> = {}) {
  return {
    batch_id: 'batch-1',
    kind,
    warehouse_id: WAREHOUSE,
    mode: 'UJI',
    status: 'VALIDATED',
    preview_state: 'VALID',
    preview_fingerprint: 'fp-1',
    preview_expires_at: '2099-12-31T23:59:59.000Z',
    cutoff_id: ['STOCK', 'COUNT'].includes(kind) ? CUTOFF : null,
    row_count: 1,
    source_hash: 'b'.repeat(64),
    source_adapter_version: 'uji-fixture/proposed-0.1',
    contract_version: 'proposed-0.1',
    source_reference: 'test-source',
    metadata: { kind, warehouse_id: WAREHOUSE, mode: 'UJI', contract_version: 'proposed-0.1',
      ...(['STOCK', 'COUNT'].includes(kind) ? { cutoff_id: CUTOFF } : {}) },
    ...overrides,
  };
}

function createPool(options: {
  batch?: Record<string, unknown> | null;
  cutoffStatus?: string;
  authorization?: boolean;
  expired?: boolean;
  idempotency?: { status: string; response_payload: Record<string, unknown>; expired: boolean } | null;
} = {}) {
  const queries: string[] = [];
  const auditValues: unknown[][] = [];
  const batch = options.batch === undefined ? batchRow('EXPECTED') : options.batch;
  const normalized = batch?.kind === 'STOCK'
    ? { material_code: 'MAT', uom: 'KG', system_quantity: '10' }
    : { material_code: 'MAT', uom: 'KG', source_ref: 'EXP-1', expected_quantity: '10',
        supplier_code: 'SUP', requested_date: '2026-12-12' };
  let readingRevision = false;
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      queries.push(sql);
      if (sql.includes('FOR SHARE OF u, uw, w')) {
        return { rowCount: options.authorization === false ? 0 : 1, rows: [{}] };
      }
      if (sql.includes('INSERT INTO audit_events')) {
        auditValues.push(values ?? []);
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('FROM import_batches') && !sql.includes('inventory_content_hash=')) {
        return batch ? { rowCount: 1, rows: [batch] } : { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM idempotency_records')) {
        return options.idempotency
          ? { rowCount: 1, rows: [options.idempotency] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.includes('<= clock_timestamp() AS expired')) {
        return { rowCount: 1, rows: [{ expired: options.expired ?? false }] };
      }
      if (sql.includes('FROM import_preview_revisions')) {
        let actual;
        readingRevision = true;
        try {
          actual = await validateStagedImport(client as unknown as PoolClient, batch as unknown as PersistedBatch);
        } finally {
          readingRevision = false;
        }
        return { rowCount: 1, rows: [{
          id: 'preview-1', result: actual.result, expires_at: batch?.preview_expires_at,
          warning_set_hash: WARNING_HASH,
          validation_fingerprint: actual.validationFingerprint, reference_snapshot_hash: actual.referenceHash,
        }] };
      }
      if (sql.includes('FROM staging_rows WHERE batch_id')) return { rows: [{ id: 'row-1', row_number: 1, component: 'file', raw: {}, normalized }] };
      if (sql.includes('FROM materials')) return { rows: [{ id: 'mat-1', code: 'MAT' }] };
      if (sql.includes('FROM suppliers')) return { rows: [{ id: 'sup-1', code: 'SUP' }] };
      if (sql.includes('FROM inbound_references') || sql.includes('inventory_content_hash=$8') || sql.includes('b.inventory_content_hash IS NULL')) return { rows: [] };
      if (sql.includes('FROM cutoff_contexts')) {
        return { rows: [{ id: CUTOFF, status: readingRevision ? 'SIMULATED' : options.cutoffStatus ?? 'SIMULATED' }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release: () => undefined,
  };
  return { pool: { connect: async () => client } as never, queries, auditValues };
}

function input(): DomainCommitInput {
  return {
    actor: { actor_id: 'u-1', role: 'WAREHOUSE', warehouse_ids: [WAREHOUSE] },
    batchId: 'batch-1',
    previewFingerprint: 'fp-1',
    warningSetHash: WARNING_HASH,
    correlationId: '00000000-0000-4000-8000-000000000001',
    idempotencyKey: '11111111-1111-4111-8111-111111111111',
  };
}

function trackingWriters(calls: ImportKind[]): Record<ImportKind, DomainCommitWriter> {
  return Object.fromEntries(KINDS.map((kind) => [kind, {
    kind,
    source: 'test',
    async write() { calls.push(kind); },
  }])) as unknown as Record<ImportKind, DomainCommitWriter>;
}

describe('Domain commit orchestration (fail-closed)', () => {
  it.each(KINDS)('%s: writer default aktif dan menunjuk migrasi 012', (kind) => {
    const writer = DOMAIN_COMMIT_WRITERS[kind];
    expect(writer.kind).toBe(kind);
    expect(writer.source).toContain('012_uji_domain_commit_tables.sql');
    expect(typeof writer.write).toBe('function');
  });

  it('memakai client transaksi yang sama dan meng-commit ketika writer tersedia', async () => {
    const { pool, queries, auditValues } = createPool();
    const calls: ImportKind[] = [];
    await commitDomainBatch(pool, input(), trackingWriters(calls));
    expect(calls).toEqual(['EXPECTED']);
    expect(queries).toContain('COMMIT');
    expect(auditValues).toHaveLength(1);
    expect(auditValues[0]).toContain('import.commit');
    expect(auditValues[0]).toContain('SUCCESS');
  });

  it('tidak memanggil writer dan mengaudit DENIED untuk non-owner', async () => {
    const { pool, queries, auditValues } = createPool({ batch: null });
    const calls: ImportKind[] = [];
    await expect(commitDomainBatch(pool, input(), trackingWriters(calls))).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
    expect(calls).toEqual([]);
    expect(queries).toContain('ROLLBACK');
    expect(auditValues[0]).toContain('DENIED');
    expect(auditValues[0]).toContain(null);
  });

  it('mengunci cutoff STOCK sebelum writer dan memblokir status yang tidak valid', async () => {
    const { pool, queries } = createPool({ batch: batchRow('STOCK'), cutoffStatus: 'VERIFIED' });
    const calls: ImportKind[] = [];
    await expect(commitDomainBatch(pool, input(), trackingWriters(calls))).rejects.toMatchObject({
      code: 'PREVIEW_STALE',
    });
    expect(calls).toEqual([]);
    expect(queries.some((sql) => sql.includes('FROM cutoff_contexts') && sql.includes('FOR SHARE'))).toBe(true);
    expect(queries).toContain('ROLLBACK');
  });

  it('memutar ulang commit dengan key dan fingerprint yang sama tanpa memanggil writer', async () => {
    const { pool, auditValues } = createPool({
      idempotency: {
        status: 'COMPLETED',
        response_payload: { batch_id: 'batch-1', fingerprint: 'fp-1', committed_count: 7 },
        expired: false,
      },
    });
    const calls: ImportKind[] = [];
    const result = await commitDomainBatch(pool, input(), trackingWriters(calls));
    expect(result).toMatchObject({ batch_id: 'batch-1', state: 'COMMITTED', committed_count: 7, replayed: true });
    expect(calls).toEqual([]);
    expect(auditValues).toHaveLength(0);
  });

  it('mengambil alih reservation idempotency yang sudah kedaluwarsa', async () => {
    const { pool, queries } = createPool({
      idempotency: {
        status: 'IN_PROGRESS',
        response_payload: {},
        expired: true,
      },
    });
    const calls: ImportKind[] = [];
    await commitDomainBatch(pool, input(), trackingWriters(calls));
    expect(calls).toEqual(['EXPECTED']);
    expect(queries.some((sql) => sql.includes('DELETE FROM idempotency_records'))).toBe(true);
  });

  it('menolak state selain PREVIEW_READY dan fingerprint yang berubah', async () => {
    const staged = createPool({ batch: batchRow('EXPECTED', { status: 'STAGED' }) });
    await expect(commitDomainBatch(staged.pool, input())).rejects.toMatchObject({
      code: 'BATCH_STATE_INVALID',
    });
    const changed = createPool();
    await expect(commitDomainBatch(changed.pool, { ...input(), previewFingerprint: 'fp-lain' }))
      .rejects.toMatchObject({ code: 'PREVIEW_CHANGED' });
  });

  it('menolak mode ACTUAL dan otorisasi yang dicabut dalam transaksi', async () => {
    const actual = createPool({ batch: batchRow('EXPECTED', { mode: 'ACTUAL' }) });
    await expect(commitDomainBatch(actual.pool, input())).rejects.toMatchObject({
      code: 'MODE_NOT_ENABLED',
    });
    const revoked = createPool({ authorization: false });
    await expect(commitDomainBatch(revoked.pool, input())).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  });

  it.each(['fp-1', 'fp-lain'])('menolak preview kedaluwarsa dengan fingerprint %s sebelum writer', async (previewFingerprint) => {
    const { pool, queries, auditValues } = createPool({ expired: true });
    const calls: ImportKind[] = [];
    await expect(commitDomainBatch(pool, { ...input(), previewFingerprint }, trackingWriters(calls))).rejects.toMatchObject({
      statusCode: 410,
      code: 'PREVIEW_EXPIRED',
    });
    expect(calls).toEqual([]);
    expect(queries).toContain('ROLLBACK');
    expect(auditValues[0]?.[7]).toBe('PREVIEW_EXPIRED');
  });

  it('menolak preview INVALID sebelum writer tanpa memanggil writer', async () => {
    const { pool, auditValues } = createPool({ batch: batchRow('EXPECTED', { preview_state: 'INVALID' }) });
    const calls: ImportKind[] = [];
    await expect(commitDomainBatch(pool, input(), trackingWriters(calls))).rejects.toMatchObject({
      code: 'BATCH_STATE_INVALID',
    });
    expect(calls).toEqual([]);
    expect(auditValues[0]?.[7]).toBe('STATE_CONFLICT');
  });

  it('memblokir writer ketika warning belum diakui', async () => {
    const { pool, auditValues } = createPool();
    const calls: ImportKind[] = [];
    await expect(commitDomainBatch(pool, { ...input(), warningSetHash: undefined }, trackingWriters(calls))).rejects.toMatchObject({
      statusCode: 409,
      code: 'WARNING_ACKNOWLEDGEMENT_OPEN',
    });
    expect(calls).toEqual([]);
    expect(auditValues[0]?.[7]).toBe('WARNING_ACKNOWLEDGEMENT_OPEN');
  });

  it('mengizinkan writer ketika warning sudah diakui', async () => {
    const { pool } = createPool();
    const calls: ImportKind[] = [];
    await commitDomainBatch(pool, { ...input(), acknowledgeWarnings: true }, trackingWriters(calls));
    expect(calls).toEqual(['EXPECTED']);
  });

  it('menggulung transaksi ketika writer test double gagal', async () => {
    const { pool, queries } = createPool();
    const writers = Object.fromEntries(KINDS.map((kind) => [kind, {
      kind,
      source: 'test',
      async write() { throw new Error('writer gagal'); },
    }])) as unknown as Record<ImportKind, DomainCommitWriter>;
    await expect(commitDomainBatch(pool, input(), writers)).rejects.toThrow('writer gagal');
    expect(queries).toContain('ROLLBACK');
  });
});
