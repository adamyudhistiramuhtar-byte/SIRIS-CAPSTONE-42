import { describe, expect, it } from 'vitest';
import { computeImportStageFingerprint, PostgresImportStagingRepository, sourceHash } from './import-staging.repository.js';
import { StageError } from './staging-contract.js';
import { AppError } from '../../errors/app-error.js';
import { toApiHistoryState } from './batch-status.js';

function createFakeClient() {
  const queries: string[] = [];
  const client = {
    query: async (sql: string, _params?: unknown[]) => {
      queries.push(sql);
      if (sql.includes('FOR SHARE OF u, uw, w')) return { rowCount: 1, rows: [{}] };
      if (sql.includes('ON CONFLICT (actor_id, action_type, idempotency_key)')) return { rowCount: 1, rows: [] };
      if (sql.includes('FROM idempotency_records')) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [] };
    },
    release: () => undefined,
  };
  return { client, queries };
}

function createPool(client: unknown) {
  return { connect: async () => client } as never;
}

function baseInput() {
  return {
    actor: { actor_id: 'u-1', role: 'PURCHASING' as const, warehouse_ids: ['10000000-0000-4000-8000-000000000001'] },
    metadata: {
      kind: 'EXPECTED' as const,
      warehouse_id: '10000000-0000-4000-8000-000000000001',
      mode: 'UJI' as const,
      contract_version: 'proposed-0.1',
      source_name: 'UJI-expected.csv',
      source_reference: 'UJI-SRC-EXP-001',
    },
    rows: [],
    fileName: 'expected.json',
    fileSize: 2,
    sourceAdapterVersion: 'srs50-uji-fixture-0.1',
    sourceMetadata: {},
    sourceHash: sourceHash(Buffer.from('[]')),
    correlationId: '00000000-0000-4000-8000-000000000001',
    idempotencyKey: '11111111-1111-4111-8111-111111111111',
    fingerprint: 'fingerprint-1',
  };
}

describe('Import staging idempotency (API-01)', () => {
  it('menghitung fingerprint deterministik dari payload staging', () => {
    const input = {
      kind: 'EXPECTED' as const,
      warehouseId: '10000000-0000-4000-8000-000000000001',
      mode: 'UJI' as const,
      contractVersion: 'proposed-0.1',
      sourceAdapterVersion: 'srs50-uji-fixture-0.1',
      sourceHash: sourceHash(Buffer.from('[]')),
      sourceReference: 'UJI-SRC-EXP-001',
      sourceTimezone: null,
      cutoffId: null,
      metadata: { kind: 'EXPECTED', warehouse_id: '10000000-0000-4000-8000-000000000001', mode: 'UJI', contract_version: 'proposed-0.1', source_name: 'UJI-expected.csv', source_reference: 'UJI-SRC-EXP-001' },
      rowCount: 0,
    };
    expect(computeImportStageFingerprint(input)).toBe(computeImportStageFingerprint(input));
    expect(computeImportStageFingerprint({ ...input, rowCount: 1 })).not.toBe(computeImportStageFingerprint(input));
    const reordered = {
      ...input,
      metadata: {
        source_reference: input.metadata.source_reference,
        source_name: input.metadata.source_name,
        mode: input.metadata.mode,
        contract_version: input.metadata.contract_version,
        warehouse_id: input.metadata.warehouse_id,
        kind: input.metadata.kind,
      },
    };
    expect(computeImportStageFingerprint(reordered)).toBe(computeImportStageFingerprint(input));
    expect(computeImportStageFingerprint({
      ...input,
      metadata: { ...input.metadata, source_reference: 'UJI-SRC-EXP-002' },
    })).not.toBe(computeImportStageFingerprint(input));
  });

  it('menyimpan batch dan reservation idempotency pada transaksi yang sama', async () => {
    const { client, queries } = createFakeClient();
    const repository = new PostgresImportStagingRepository(createPool(client));
    const result = await repository.createBatch({
      actor: { actor_id: 'u-1', role: 'PURCHASING', warehouse_ids: ['w-1'] },
      metadata: {
        kind: 'EXPECTED', warehouse_id: '10000000-0000-4000-8000-000000000001', mode: 'UJI',
        contract_version: 'proposed-0.1', source_name: 'UJI-expected.csv', source_reference: 'UJI-SRC-EXP-001',
      },
      rows: [],
      fileName: 'expected.json',
      fileSize: 2,
      sourceAdapterVersion: 'srs50-uji-fixture-0.1',
      sourceMetadata: {},
      sourceHash: sourceHash(Buffer.from('[]')),
      correlationId: '00000000-0000-4000-8000-000000000001',
      idempotencyKey: '11111111-1111-4111-8111-111111111111',
      fingerprint: 'fingerprint-1',
    });

    expect(result.status).toBe('STAGED');
    expect(result.batch_id).toBeTruthy();
    expect(result.replayed).toBeUndefined();
    expect(queries.some((sql) => sql.includes('FROM idempotency_records'))).toBe(false);
    expect(client).toBeDefined();
  });

  it('menolak stage baru ketika reservation idempotency sudah berstatus non-COMPLETED', async () => {
    const queries: string[] = [];
    const client = {
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.includes('FOR SHARE OF u, uw, w')) return { rowCount: 1, rows: [{}] };
        if (sql.includes('ON CONFLICT (actor_id, action_type, idempotency_key)')) return { rowCount: 0, rows: [] };
        if (sql.includes('FROM idempotency_records')) return { rowCount: 1, rows: [{ status: 'IN_PROGRESS', response_payload: null }] };
        return { rowCount: 1, rows: [] };
      },
      release: () => undefined,
    };
    const repository = new PostgresImportStagingRepository(createPool(client));
    await expect(
      repository.createBatch({
        actor: { actor_id: 'u-1', role: 'PURCHASING', warehouse_ids: ['w-1'] },
        metadata: {
          kind: 'EXPECTED', warehouse_id: '10000000-0000-4000-8000-000000000001', mode: 'UJI',
          contract_version: 'proposed-0.1', source_name: 'UJI-expected.csv', source_reference: 'UJI-SRC-EXP-001',
        },
        rows: [],
        fileName: 'expected.json',
        fileSize: 2,
        sourceAdapterVersion: 'srs50-uji-fixture-0.1',
        sourceMetadata: {},
        sourceHash: sourceHash(Buffer.from('[]')),
        correlationId: '00000000-0000-4000-8000-000000000001',
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
        fingerprint: 'fingerprint-1',
      }),
    ).rejects.toBeInstanceOf(StageError);
  });

  it('mengembalikan replay dengan penanda replayed untuk key dan fingerprint yang sama', async () => {
    const client = {
      query: async (sql: string) => {
        if (sql.includes('FOR SHARE OF u, uw, w')) return { rowCount: 1, rows: [{}] };
        if (sql.includes('ON CONFLICT (actor_id, action_type, idempotency_key)')) return { rowCount: 0, rows: [] };
        if (sql.includes('FROM idempotency_records')) return {
          rowCount: 1,
          rows: [{ status: 'COMPLETED', response_payload: { batch_id: 'staged-uji-1', fingerprint: 'fingerprint-1' } }],
        };
        if (sql.includes('FROM import_batches')) return {
          rowCount: 1,
          rows: [{
            batch_id: 'staged-uji-1', kind: 'EXPECTED',
            warehouse_id: '10000000-0000-4000-8000-000000000001', mode: 'UJI', status: 'VALIDATED',
            preview_state: 'INVALID',
            contract_version: 'proposed-0.1', source_adapter_version: 'srs50-uji-fixture-0.1',
            source_hash: sourceHash(Buffer.from('[]')), row_count: 0,
          }],
        };
        return { rowCount: 0, rows: [] };
      },
      release: () => undefined,
    };
    const repository = new PostgresImportStagingRepository(createPool(client));
    const result = await repository.createBatch({
      actor: { actor_id: 'u-1', role: 'PURCHASING', warehouse_ids: ['w-1'] },
      metadata: {
        kind: 'EXPECTED', warehouse_id: '10000000-0000-4000-8000-000000000001', mode: 'UJI',
        contract_version: 'proposed-0.1', source_name: 'UJI-expected.csv', source_reference: 'UJI-SRC-EXP-001',
      },
      rows: [],
      fileName: 'expected.json',
      fileSize: 2,
      sourceAdapterVersion: 'srs50-uji-fixture-0.1',
      sourceMetadata: {},
      sourceHash: sourceHash(Buffer.from('[]')),
      correlationId: '00000000-0000-4000-8000-000000000001',
      idempotencyKey: '11111111-1111-4111-8111-111111111111',
      fingerprint: 'fingerprint-1',
    });
    expect(result.batch_id).toBe('staged-uji-1');
    expect(result.replayed).toBe(true);
    expect(toApiHistoryState(result.status, result.preview_state)).toBe('INVALID');
  });

  it('menolak key yang sama dengan fingerprint berbeda', async () => {
    const client = {
      query: async (sql: string) => {
        if (sql.includes('FOR SHARE OF u, uw, w')) return { rowCount: 1, rows: [{}] };
        if (sql.includes('ON CONFLICT (actor_id, action_type, idempotency_key)')) return { rowCount: 0, rows: [] };
        if (sql.includes('FROM idempotency_records')) return {
          rowCount: 1,
          rows: [{ status: 'COMPLETED', response_payload: { batch_id: 'staged-uji-1', fingerprint: 'fingerprint-lain' } }],
        };
        return { rowCount: 1, rows: [] };
      },
      release: () => undefined,
    };
    const repository = new PostgresImportStagingRepository(createPool(client));
    await expect(
      repository.createBatch({
        actor: { actor_id: 'u-1', role: 'PURCHASING', warehouse_ids: ['w-1'] },
        metadata: {
          kind: 'EXPECTED', warehouse_id: '10000000-0000-4000-8000-000000000001', mode: 'UJI',
          contract_version: 'proposed-0.1', source_name: 'UJI-expected.csv', source_reference: 'UJI-SRC-EXP-001',
        },
        rows: [],
        fileName: 'expected.json',
        fileSize: 2,
        sourceAdapterVersion: 'srs50-uji-fixture-0.1',
        sourceMetadata: {},
        sourceHash: sourceHash(Buffer.from('[]')),
        correlationId: '00000000-0000-4000-8000-000000000001',
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
        fingerprint: 'fingerprint-1',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', statusCode: 409 });
  });

  it('mengambil alih reservation yang sudah kedaluwarsa secara atomik', async () => {
    const { client, queries } = createFakeClient();
    const repository = new PostgresImportStagingRepository(createPool(client));
    const result = await repository.createBatch(baseInput());
    expect(result.status).toBe('STAGED');
    expect(result.preview_state).toBeNull();
    expect(queries.find((sql) => sql.includes('idempotency_records.expires_at <= CURRENT_TIMESTAMP')))
      .toBeTruthy();
    expect(queries.some((sql) => sql.includes('FROM idempotency_records'))).toBe(false);
  });

  it('memeriksa otorisasi sebelum memutar ulang hasil idempotency', async () => {
    const queries: string[] = [];
    const client = {
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.includes('ON CONFLICT (actor_id, action_type, idempotency_key)')) return { rowCount: 0, rows: [] };
        if (sql.includes('FROM idempotency_records')) return {
          rowCount: 1,
          rows: [{ status: 'COMPLETED', response_payload: { batch_id: 'staged-uji-1', fingerprint: 'fingerprint-1' } }],
        };
        if (sql.includes('FOR SHARE OF u, uw, w')) return { rowCount: 0, rows: [] };
        return { rowCount: 1, rows: [] };
      },
      release: () => undefined,
    };
    const repository = new PostgresImportStagingRepository(createPool(client));
    await expect(repository.createBatch(baseInput())).rejects.toMatchObject({ statusCode: 403 });
    expect(queries.some((sql) => sql.includes('FROM import_batches'))).toBe(false);
  });

  it('menolak replay yang berada di luar scope gudang actor', async () => {
    const client = {
      query: async (sql: string) => {
        if (sql.includes('ON CONFLICT (actor_id, action_type, idempotency_key)')) return { rowCount: 0, rows: [] };
        if (sql.includes('FROM idempotency_records')) return {
          rowCount: 1,
          rows: [{ status: 'COMPLETED', response_payload: { batch_id: 'staged-uji-1', fingerprint: 'fingerprint-1' } }],
        };
        if (sql.includes('FOR SHARE OF u, uw, w')) return { rowCount: 1, rows: [{}] };
        if (sql.includes('FROM import_batches')) return { rowCount: 0, rows: [] };
        return { rowCount: 1, rows: [] };
      },
      release: () => undefined,
    };
    const repository = new PostgresImportStagingRepository(createPool(client));
    await expect(repository.createBatch(baseInput())).rejects.toMatchObject({ statusCode: 404 });
  });

  it('mengembalikan status riwayat replay dan tidak membocorkan idempotency key ke audit konflik', async () => {
    const queries: string[] = [];
    const auditValues: unknown[][] = [];
    const client = {
      query: async (sql: string, params?: unknown[]) => {
        queries.push(sql);
        if (sql.includes('ON CONFLICT (actor_id, action_type, idempotency_key)')) return { rowCount: 0, rows: [] };
        if (sql.includes('FROM idempotency_records')) return {
          rowCount: 1,
          rows: [{ status: 'COMPLETED', response_payload: { batch_id: 'staged-uji-1', fingerprint: 'fingerprint-lain' } }],
        };
        if (sql.includes('FOR SHARE OF u, uw, w')) return { rowCount: 1, rows: [{}] };
        if (sql.includes('INSERT INTO audit_events')) auditValues.push(params ?? []);
        return { rowCount: 1, rows: [] };
      },
      release: () => undefined,
    };
    const repository = new PostgresImportStagingRepository(createPool(client));
    await expect(repository.createBatch(baseInput())).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(auditValues[0]?.[7]).toBe('IDEMPOTENCY_CONFLICT');
    expect(String(auditValues[0]?.[8])).not.toContain(baseInput().idempotencyKey ?? '');
    expect(queries.indexOf('ROLLBACK')).toBeLessThan(queries.findIndex((sql) => sql.includes('INSERT INTO audit_events')));
  });

  it('mengizinkan hanya satu reservation saat dua request identik bersaing', async () => {
    function transactionalClient(wins: boolean) {
      const client = {
        query: async (sql: string) => {
          if (sql.includes('ON CONFLICT (actor_id, action_type, idempotency_key)')) {
            return wins ? { rowCount: 1, rows: [] } : { rowCount: 0, rows: [] };
          }
          if (sql.includes('FROM idempotency_records')) {
            return { rowCount: 1, rows: [{ status: 'IN_PROGRESS', response_payload: null }] };
          }
          if (sql.includes('FOR SHARE OF u, uw, w')) return { rowCount: 1, rows: [{}] };
          return { rowCount: 1, rows: [] };
        },
        release: () => undefined,
      };
      return client;
    }
    const clients = [transactionalClient(true), transactionalClient(false)];
    const pool = { connect: async () => clients.shift() } as never;
    const repository = new PostgresImportStagingRepository(pool);
    const settled = await Promise.allSettled([
      repository.createBatch(baseInput()),
      repository.createBatch(baseInput()),
    ]);
    expect(settled.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = settled.find((result) => result.status === 'rejected');
    expect(rejected?.status === 'rejected' ? rejected.reason : null).toMatchObject({
      name: 'StageError',
      code: 'OUTCOME_UNKNOWN',
    });
  });

  it('menolak stage STOCK/COUNT ketika cutoff UJI tidak ditemukan (CUTOFF_UNVERIFIED, bukan 500)', async () => {
    const input = {
      ...baseInput(),
      metadata: {
        kind: 'STOCK' as const,
        warehouse_id: '10000000-0000-4000-8000-000000000001',
        mode: 'UJI' as const,
        contract_version: 'proposed-0.1' as const,
        source_name: 'UJI-stock.csv',
        source_reference: 'UJI-SRC-STK-001',
        cutoff_id: '00000000-0000-4000-8000-000000000002',
      },
    };
    const { client } = createFakeClient();
    const repository = new PostgresImportStagingRepository(createPool(client));
    await expect(repository.createBatch(input)).rejects.toMatchObject({ code: 'CUTOFF_UNVERIFIED', statusCode: 422 });
  });
});

describe('Import staging: kegagalan FK selain cutoff (B2.4)', () => {
  function stockInput() {
    const input = baseInput();
    return {
      ...input,
      actor: { ...input.actor, role: 'WAREHOUSE' as const },
      metadata: {
        ...input.metadata,
        kind: 'STOCK' as const,
        cutoff_id: '00000000-0000-4000-8000-0000000000ff',
      },
    };
  }

  function clientRejectingBatchInsert(error: Error & { code?: string; constraint?: string }) {
    const queries: string[] = [];
    const auditValues: unknown[][] = [];
    const client = {
      query: async (sql: string, params?: unknown[]) => {
        queries.push(sql);
        if (sql.includes('FOR SHARE OF u, uw, w')) return { rowCount: 1, rows: [{}] };
        if (sql.includes('ON CONFLICT (actor_id, action_type, idempotency_key)')) return { rowCount: 1, rows: [] };
        if (sql.includes('FROM cutoff_contexts')) {
          const { warehouse_id, cutoff_id } = stockInput().metadata;
          return { rowCount: 1, rows: [{ id: cutoff_id, warehouse_id, mode: 'UJI', status: 'SIMULATED' }] };
        }
        if (sql.includes('INSERT INTO import_batches')) throw error;
        if (sql.includes('INSERT INTO audit_events')) auditValues.push(params ?? []);
        return { rowCount: 1, rows: [] };
      },
      release: () => undefined,
    };
    return { client, queries, auditValues };
  }

  function pgError(code: string, constraint: string) {
    return Object.assign(new Error('violates foreign key constraint'), { code, constraint });
  }

  it('pelanggaran FK lain tetap STAGING_FAILED dan tidak disamakan dengan cutoff', async () => {
    const { client, auditValues } = clientRejectingBatchInsert(pgError('23503', 'import_batches_warehouse_id_fkey'));
    const repository = new PostgresImportStagingRepository(createPool(client));
    await expect(repository.createBatch(stockInput())).rejects.toMatchObject({ name: 'StageError', code: 'STAGING_FAILED' });
    expect(JSON.parse(String(auditValues[0]?.[8]))).toMatchObject({ failure_code: 'STAGING_FAILED' });
  });
});

describe('Import staging: audit penolakan CUTOFF_UNVERIFIED', () => {
  function rejectingSetup(kind: 'STOCK' | 'COUNT', auditFails: boolean) {
    const rejection = new AppError(422, 'CUTOFF_UNVERIFIED', 'Cutoff UJI tidak ditemukan.');
    const auditValues: unknown[][] = [];
    const client = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.includes('FROM cutoff_contexts')) throw rejection;
        if (sql.includes('INSERT INTO audit_events')) {
          auditValues.push(params ?? []);
          if (auditFails) throw new Error('audit tidak tersedia');
        }
        return { rowCount: 1, rows: [{}] };
      },
      release: () => undefined,
    };
    const base = baseInput();
    const input = {
      ...base,
      actor: { ...base.actor, role: 'WAREHOUSE' as const },
      idempotencyKey: null,
      metadata: { ...base.metadata, kind, cutoff_id: '00000000-0000-4000-8000-0000000000ff' },
    };
    const repository = new PostgresImportStagingRepository(createPool(client));
    return { rejection, auditValues, input, repository };
  }

  it.each(['STOCK', 'COUNT'] as const)('stage %s yang ditolak CUTOFF_UNVERIFIED memicu satu recordAuditEvent FAILURE', async (kind) => {
    const { rejection, auditValues, input, repository } = rejectingSetup(kind, false);
    await expect(repository.createBatch(input)).rejects.toBe(rejection);
    expect(auditValues).toHaveLength(1);
    expect(auditValues[0]?.[4]).toBe('import.stage');
    expect(auditValues[0]?.[5]).toBe('FAILURE');
    expect(JSON.parse(String(auditValues[0]?.[8]))).toEqual({
      kind,
      failure_code: 'CUTOFF_UNVERIFIED',
      row_count: input.rows.length,
      contract_version: input.metadata.contract_version,
      source_adapter_version: input.sourceAdapterVersion,
    });
  });

  it('pencatatan audit yang gagal tidak mengubah error CUTOFF_UNVERIFIED yang dilempar', async () => {
    const { rejection, auditValues, input, repository } = rejectingSetup('STOCK', true);
    await expect(repository.createBatch(input)).rejects.toBe(rejection);
    expect(auditValues).toHaveLength(1);
    expect(rejection).toMatchObject({ statusCode: 422, code: 'CUTOFF_UNVERIFIED' });
  });
});
