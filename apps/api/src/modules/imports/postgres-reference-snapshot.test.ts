import { describe, expect, it, vi } from 'vitest';
import type { ImportDependencies } from './import-dependencies.js';
import { normalizedContractForAdapter, readUjiReferenceSnapshot, referenceSnapshotHash } from './postgres-reference-snapshot.js';

function fakeClient(referenceCodes: string[]) {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM materials')) return { rows: referenceCodes.map((code) => ({ code })) };
      if (sql.includes('FROM suppliers')) return { rows: [{ code: 'UJI-SUP-01' }] };
      if (sql.includes('FROM cutoff_contexts')) return { rows: [{ id: 'cutoff-uji', status: 'OPEN' }] };
      if (sql.includes('FROM inbound_references')) {
        return { rows: [{ source_ref: 'UJI-IN-001', material_code: 'UJI-MAT-01', uom: 'KG' }] };
      }
      if (sql.includes('FROM commitment_events')) {
        return { rows: [{
          inbound_source_ref: 'UJI-IN-001', event_ref: 'UJI-COM-001',
          event_type: 'INITIAL', event_at: new Date('2026-11-10T08:00:00+07:00'),
        }] };
      }
      throw new Error('Unexpected reference query');
    }),
  } as never;
}

describe('PostgreSQL UJI reference snapshot boundary', () => {
  it('hashes source rows deterministically without deriving a revision from timestamps', async () => {
    const scope = { batchId: 'batch-uji', kind: 'EXPECTED' as const, warehouseId: 'wh-uji', mode: 'UJI' as const };
    const deps: ImportDependencies = {
      materialCodes: ['UJI-MAT-01', 'UJI-MAT-02'], supplierCodes: [], inboundRefs: ['UJI-IN-001'],
      events: [], cutoffId: null, sourceHash: 'test-hash', sourceReference: null, sourceName: null,
    };
    const first = await readUjiReferenceSnapshot(fakeClient(['UJI-MAT-01']), scope, deps);
    const repeat = await readUjiReferenceSnapshot(fakeClient(['UJI-MAT-01']), scope, deps);
    const changed = await readUjiReferenceSnapshot(fakeClient(['UJI-MAT-01', 'UJI-MAT-02']), scope, deps);

    expect(first.version).toMatch(/^[0-9a-f]{64}$/);
    expect(first.version).toBe(repeat.version);
    expect(referenceSnapshotHash(first)).toBe(referenceSnapshotHash(repeat));
    expect(first.version).not.toBe(changed.version);
    expect(first.expected).toEqual([
      { sourceRef: 'UJI-IN-001', committed: true, uom: 'KG', mode: 'UJI', warehouseId: 'wh-uji' },
    ]);
    expect(first.commitments).toEqual([]);
    expect(first.cutoffs).toEqual([]);
    expect(first.materials[0]?.uom).toBe('');
  });

  it('requires an explicit adapter to normalized contract mapping', () => {
    expect(normalizedContractForAdapter('EXPECTED', 'uji-fixture/proposed-0.1')).toBe('proposed-0.1');
    expect(normalizedContractForAdapter('EXPECTED', 'uji-tabular/candidate-0.1')).toBe('proposed-0.1');
    expect(normalizedContractForAdapter('EXPECTED', 'fixture/latest')).toBeUndefined();
  });
});
