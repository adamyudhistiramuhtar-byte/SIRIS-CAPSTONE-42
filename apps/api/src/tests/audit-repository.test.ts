import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import {
  AUDIT_ACTIONS, AUDIT_REASON_CODES, LEGACY_AUDIT_REASON_CODES, SRS52_DENIAL_REASON_CODES,
  canonicalAuditAction, recordAuditEvent, type AuditEventInput,
} from '../audit/audit.repository.js';
import { PostgresImportStagingRepository } from '../modules/imports/import-staging.repository.js';
import { StageError } from '../modules/imports/staging-contract.js';
import type { StageActor, StageMetadata } from '../modules/imports/staging-contract.js';

interface RecordedQuery {
  text: string;
  values?: unknown[];
}

interface FakeClient {
  queries: RecordedQuery[];
  release: () => void;
  query: (text: string, values?: unknown[]) => Promise<unknown>;
}

function createFakeClient(queries: RecordedQuery[], failOn?: string): FakeClient {
  const client: FakeClient = {
    queries,
    release: () => undefined,
    query: async (text: string, values?: unknown[]) => {
      queries.push({ text, values });
      if (failOn && text.includes(failOn)) throw new Error('simulated staging failure');
      return { rows: [], rowCount: 1 };
    },
  };
  return client;
}

function createFakePool(clients: FakeClient[], factory?: (index: number) => FakeClient): Pool {
  const pool = {
    connect: async () => {
      const client = (factory ?? (() => createFakeClient([], undefined)))(clients.length);
      clients.push(client);
      return client;
    },
  };
  return pool as unknown as Pool;
}

describe('UC-15 audit repository: catat kegagalan operasi setelah rollback', () => {
  it('menerima aksi kanonik rekonsiliasi dan bukti pada filter audit', () => {
    expect(AUDIT_ACTIONS).toEqual(expect.arrayContaining([
      'import.commit', 'reconciliation.create', 'evidence.create',
    ]));
  });

  it('mencatat event import.stage dengan outcome FAILURE pada transaksi audit baru', async () => {
    const clients: FakeClient[] = [];
    const pool = createFakePool(clients);
    const event: AuditEventInput = {
      actorId: 'actor-1',
      warehouseId: 'warehouse-1',
      mode: 'UJI',
      batchId: 'batch-1',
      action: 'import.stage',
      outcome: 'FAILURE',
      correlationId: 'correlation-1',
      contextSafe: { kind: 'EXPECTED', failure_code: 'STAGING_FAILED' },
    };

    await recordAuditEvent(pool, event);

    expect(clients[0]!.queries.map((item) => item.text)).toEqual([
      'BEGIN', expect.stringContaining('INSERT INTO audit_events'), 'COMMIT',
    ]);
    expect(clients[0]!.queries[1]?.values?.[9]).toBe('USER');
  });

  it('mencatat reason_code yang disetujui tanpa mengubah aksi legacy', async () => {
    const clients: FakeClient[] = [];
    const pool = createFakePool(clients);
    const base: AuditEventInput = {
      actorId: 'actor-1', warehouseId: 'warehouse-1', mode: 'UJI', batchId: 'batch-1',
      action: 'import.commit', outcome: 'FAILURE', correlationId: 'correlation-1',
      contextSafe: {},
    };
    for (const reasonCode of SRS52_DENIAL_REASON_CODES) {
      const before = clients.length;
      await recordAuditEvent(pool, { ...base, reasonCode });
      const insert = clients[clients.length - 1]!.queries.find((item) => item.text.startsWith('INSERT INTO audit_events'));
      expect(insert?.values?.[7]).toBe(reasonCode);
      expect(clients.length).toBe(before + 1);
    }
    expect(AUDIT_REASON_CODES).toEqual(expect.arrayContaining([
      ...LEGACY_AUDIT_REASON_CODES, ...SRS52_DENIAL_REASON_CODES,
    ]));
    expect(SRS52_DENIAL_REASON_CODES).toHaveLength(6);
  });

  it('menolak reason_code di luar allowlist sebelum menulis', async () => {
    const clients: FakeClient[] = [];
    const pool = createFakePool(clients);
    await expect(recordAuditEvent(pool, {
      actorId: 'actor-1', warehouseId: 'warehouse-1', mode: 'UJI', batchId: null,
      action: 'import.cancel', outcome: 'DENIED', correlationId: 'correlation-1',
      reasonCode: 'NOT_APPROVED' as never, contextSafe: {},
    })).rejects.toThrow('INVALID_AUDIT_REASON_CODE');
    expect(clients[0]!.queries.some((item) => item.text.startsWith('INSERT INTO audit_events'))).toBe(false);
  });

  it('menyimpan staging batch yang gagal dan tetap melempar StageError', async () => {
    const clients: FakeClient[] = [];
    const pool = createFakePool(clients, (index) => createFakeClient([], index === 0 ? 'INSERT INTO staging_rows' : undefined));
    const metadata: StageMetadata = {
      kind: 'EXPECTED',
      warehouse_id: 'warehouse-1',
      mode: 'UJI',
      contract_version: 'proposed-0.1',
      source_name: 'UJI-expected.csv',
      source_reference: 'UJI-SRC-EXPECTED-001',
    };
    const actor: StageActor = { actor_id: 'actor-1', role: 'PURCHASING', warehouse_ids: ['warehouse-1'] };
    const repository = new PostgresImportStagingRepository(pool as never);

    let caught: unknown;
    try {
      await repository.createBatch({
        actor,
        metadata,
        rows: [{ row_number: 1, component: 'file', raw: {}, normalized: {} }],
        fileName: 'expected.proposed-0.1.json',
        fileSize: 10,
        sourceAdapterVersion: 'uji-fixture/proposed-0.1',
        sourceMetadata: {},
        sourceHash: 'a'.repeat(64),
        correlationId: 'correlation-2',
      });
    } catch (error) { caught = error; }

    expect(caught).toBeInstanceOf(StageError);
    expect((caught as StageError).code).toBe('STAGING_FAILED');
    expect(clients[1]!.queries.map((item) => item.text)).toEqual([
      'BEGIN',
      expect.stringContaining('INSERT INTO audit_events'),
      'COMMIT',
    ]);
  });

  it('memetakan aksi legacy ke katalog kanonik import.* tanpa mengubah histori', () => {
    expect(canonicalAuditAction('IMPORT_STAGED')).toBe('import.stage');
    expect(canonicalAuditAction('IMPORT_VALIDATED')).toBe('import.validate');
    expect(canonicalAuditAction('IMPORT_COMMITTED')).toBe('import.commit');
    expect(canonicalAuditAction('IMPORT_CANCELLED')).toBe('import.cancel');
    expect(canonicalAuditAction('import.stage')).toBe('import.stage');
  });
});
