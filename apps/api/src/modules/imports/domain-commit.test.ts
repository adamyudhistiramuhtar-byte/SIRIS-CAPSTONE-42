import { describe, expect, it } from 'vitest';
import {
  DOMAIN_COMMIT_WRITERS,
  commitDomainBatch,
  type DomainCommitInput,
  type DomainCommitWriter,
} from './domain-commit.js';
import type { ImportKind } from './staging-contract.js';

const WAREHOUSE = '10000000-0000-4000-8000-000000000001';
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
    row_count: 0,
    ...overrides,
  };
}

function createPool(options: {
  batch?: Record<string, unknown> | null;
  cutoffStatus?: string;
  authorization?: boolean;
  expired?: boolean;
  /** `issue_key` baris WARNING per batch_id. */
  warnings?: Record<string, Array<string | null>>;
  idempotency?: { status: string; response_payload: Record<string, unknown>; expired: boolean } | null;
} = {}) {
  const queries: string[] = [];
  const auditValues: unknown[][] = [];
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      queries.push(sql);
      if (sql.includes('FOR SHARE OF u, uw, w')) {
        return { rowCount: options.authorization === false ? 0 : 1, rows: [{}] };
      }
      if (sql.includes('FROM import_batches')) {
        const batch = options.batch === undefined ? batchRow('EXPECTED') : options.batch;
        return batch ? { rowCount: 1, rows: [batch] } : { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM idempotency_records')) {
        return options.idempotency
          ? { rowCount: 1, rows: [options.idempotency] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.includes('<= CURRENT_TIMESTAMP AS expired')) {
        return { rowCount: 1, rows: [{ expired: options.expired ?? false }] };
      }
      if (sql.includes('FROM validation_issues')) {
        expect(sql).toContain("WHERE batch_id=$1 AND severity='WARNING'");
        const rows = (options.warnings?.[String(values?.[0])] ?? []).map((key) => ({ issue_key: key }));
        return { rowCount: rows.length, rows };
      }
      if (sql.includes('FROM cutoff_contexts')) {
        return {
          rowCount: 1,
          rows: [{
            id: CUTOFF,
            warehouse_id: WAREHOUSE,
            mode: 'UJI',
            status: options.cutoffStatus ?? 'SIMULATED',
          }],
        };
      }
      if (sql.includes('INSERT INTO audit_events')) auditValues.push(values ?? []);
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
      code: 'CUTOFF_UNVERIFIED',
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

  it('menolak preview kedaluwarsa sebelum writer dan mengaudit PREVIEW_EXPIRED', async () => {
    const { pool, queries, auditValues } = createPool({ expired: true });
    const calls: ImportKind[] = [];
    await expect(commitDomainBatch(pool, input(), trackingWriters(calls))).rejects.toMatchObject({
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
    const { pool, auditValues } = createPool({ warnings: { 'batch-1': ['warn_a'] } });
    const calls: ImportKind[] = [];
    await expect(commitDomainBatch(pool, input(), trackingWriters(calls))).rejects.toMatchObject({
      statusCode: 409,
      code: 'WARNING_ACKNOWLEDGEMENT_OPEN',
    });
    expect(calls).toEqual([]);
    expect(auditValues[0]?.[7]).toBe('WARNING_ACKNOWLEDGEMENT_OPEN');
  });

  it('mengizinkan writer ketika warning sudah diakui', async () => {
    const { pool } = createPool({ warnings: { 'batch-1': ['warn_a'] } });
    const calls: ImportKind[] = [];
    await commitDomainBatch(pool, { ...input(), acknowledgedWarningIds: ['warn_a'] }, trackingWriters(calls));
    expect(calls).toEqual(['EXPECTED']);
  });

  it.each<[string, Array<string | null>, string[]]>([
    ['(a) batch tanpa warning dan daftar kosong', [], []],
    ['(e) semua id warning benar', ['warn_a', 'warn_b'], ['warn_b', 'warn_a']],
  ])('%s: lolos', async (_name, keys, acknowledgedWarningIds) => {
    const { pool } = createPool({ warnings: { 'batch-1': keys } });
    const calls: ImportKind[] = [];
    await commitDomainBatch(pool, { ...input(), acknowledgedWarningIds }, trackingWriters(calls));
    expect(calls).toEqual(['EXPECTED']);
  });

  it.each<[string, Array<string | null>, string[]]>([
    ['(b) ada warning dan daftar kosong', ['warn_a'], []],
    ['(c) ada warning dan id bebas', ['warn_a'], ['bebas']],
    ['(d) dua warning dan hanya satu id benar', ['warn_a', 'warn_b'], ['warn_a', 'bebas']],
    ['(f) id warning milik batch lain', ['warn_a'], ['warn_batch_lain']],
    ['issue_key NULL, daftar kosong', [null], []],
    ['issue_key NULL, teks "null" dikirim', [null], ['null']],
    ['issue_key NULL di samping warning yang diakui', ['warn_a', null], ['warn_a']],
  ])('%s: 409 WARNING_ACKNOWLEDGEMENT_OPEN', async (_name, keys, acknowledgedWarningIds) => {
    const { pool, queries } = createPool({
      warnings: { 'batch-1': keys, 'batch-2': ['warn_batch_lain'] },
    });
    const calls: ImportKind[] = [];
    await expect(commitDomainBatch(pool, { ...input(), acknowledgedWarningIds }, trackingWriters(calls)))
      .rejects.toMatchObject({ statusCode: 409, code: 'WARNING_ACKNOWLEDGEMENT_OPEN' });
    expect(calls).toEqual([]);
    expect(queries).toContain('ROLLBACK');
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
