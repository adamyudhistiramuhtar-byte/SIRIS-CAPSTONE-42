import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createImportValidationService,
  snapshotReferenceResolver,
  type ImportKind,
  type ImportValidationInput,
  type ReferenceSnapshot,
} from '../modules/import-validation/index.js';

const fixtureFiles: Record<ImportKind, string> = {
  EXPECTED: 'expected.proposed-0.1.json',
  COMMITMENT: 'commitment.proposed-0.1.json',
  RECEIVING: 'receiving.proposed-0.1.json',
  STOCK: 'stock.proposed-0.1.json',
  COUNT: 'count.proposed-0.1.json',
};

const referenceSnapshot: ReferenceSnapshot = {
  version: 'uji-reference-snapshot-1',
  materials: [
    { code: 'UJI-MAT-01', uom: 'KG', warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI' },
    { code: 'UJI-MAT-02', uom: 'L', warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI' },
    { code: 'UJI-MAT-03', uom: 'KG', warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI' },
  ],
  suppliers: [
    { code: 'UJI-SUP-01', warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI' },
    { code: 'UJI-SUP-02', warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI' },
  ],
  expected: [
    { sourceRef: 'UJI-IN-001', committed: true, materialCode: 'UJI-MAT-01', uom: 'KG', warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI' },
    { sourceRef: 'UJI-IN-002', committed: true, materialCode: 'UJI-MAT-02', uom: 'L', warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI' },
  ],
  commitments: [],
  cutoffs: [{ id: '40000000-0000-4000-8000-000000000001', warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI', status: 'SIMULATED' }],
};

function fixtureInput<K extends ImportKind>(kind: K): ImportValidationInput<K> {
  const filename = fixtureFiles[kind];
  const fixture = JSON.parse(readFileSync(new URL(`../../../../database/fixtures/uji/${filename}`, import.meta.url), 'utf8')) as {
    contract_version: string;
    metadata: Record<string, unknown>;
    rows: Array<{ row_number: number; component?: string; normalized: unknown }>;
  };
  const metadata = fixture.metadata as ImportValidationInput<K>['metadata'];
  return {
    batchId: `uji-batch-${kind.toLowerCase()}`,
    kind,
    warehouseId: '00000000-0000-4000-8000-000000000001',
    mode: 'UJI',
    contractVersion: fixture.contract_version,
    sourceHash: `uji-source-hash-${kind.toLowerCase()}`,
    metadata,
    rows: fixture.rows.map((row) => ({ rowNumber: row.row_number, component: row.component, normalized: row.normalized })) as ImportValidationInput<K>['rows'],
    validationVersion: 'srs34-business-validator-phase-a-0.1',
    referenceSnapshot: kind === 'EXPECTED' ? { ...referenceSnapshot, expected: [] } : referenceSnapshot,
  };
}

const service = createImportValidationService({
  repository: { readReferenceSnapshot: async () => referenceSnapshot },
  referenceResolver: snapshotReferenceResolver,
});

function replaceRows<K extends ImportKind>(input: ImportValidationInput<K>, rows: ImportValidationInput<K>['rows']): ImportValidationInput<K> {
  return { ...input, rows };
}

describe('SRS-34 business/reference validator Fase A', () => {
  it.each(['EXPECTED', 'COMMITMENT', 'RECEIVING', 'STOCK', 'COUNT'] as const)('%s menerima fixture UJI proposed-0.1 yang valid', async (kind) => {
    const result = await service.validate(fixtureInput(kind));
    expect(result.status).toBe('VALID');
    expect(result.errorCount).toBe(0);
    expect(result.rowCount).toBeGreaterThan(0);
    expect(result.batchContext.mode).toBe('UJI');
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it('menolak foreign reference tanpa memantulkan nilai sumber', async () => {
    const input = fixtureInput('EXPECTED');
    const rows = input.rows.map((row, index) => index === 0
      ? { ...row, normalized: { ...row.normalized, material_code: 'PRIVATE-PARTNER-CODE' } }
      : row) as typeof input.rows;
    const result = await service.validate(replaceRows(input, rows));
    expect(result.issues.some((issue) => issue.code === 'MISSING_REFERENCE')).toBe(true);
    expect(JSON.stringify(result.issues)).not.toContain('PRIVATE-PARTNER-CODE');
  });

  it('menolak referensi pada gudang yang berbeda', async () => {
    const input = fixtureInput('EXPECTED');
    const snapshot = { ...referenceSnapshot, materials: referenceSnapshot.materials.map((item) => item.code === 'UJI-MAT-01' ? { ...item, warehouseId: 'other-warehouse' } : item) };
    const result = await service.validate({ ...input, referenceSnapshot: snapshot });
    expect(result.issues.some((issue) => issue.code === 'WAREHOUSE_MISMATCH')).toBe(true);
  });

  it('menolak referensi pada mode berbeda', async () => {
    const input = fixtureInput('EXPECTED');
    const snapshot = { ...referenceSnapshot, materials: referenceSnapshot.materials.map((item) => item.code === 'UJI-MAT-01' ? { ...item, mode: 'ACTUAL' as const } : item) };
    const result = await service.validate({ ...input, referenceSnapshot: snapshot });
    expect(result.issues.some((issue) => issue.code === 'MODE_MISMATCH')).toBe(true);
  });

  it('melaporkan duplicate event key lintas baris sebagai error', async () => {
    const input = fixtureInput('COMMITMENT');
    const first = input.rows[0];
    const second = input.rows[1];
    const duplicate = { ...second, component: 'commitment-support', normalized: { ...second.normalized, event_ref: first?.normalized.event_ref } };
    const result = await service.validate(replaceRows(input, [{ ...input.rows[0], component: 'commitment-main' }, ...input.rows.slice(1), { ...duplicate, rowNumber: 3 }] as typeof input.rows));
    const issue = result.issues.find((entry) => entry.code === 'DUPLICATE_SOURCE');
    expect(result.status).toBe('INVALID');
    expect(result.errorCount).toBeGreaterThan(0);
    expect(result.warningCount).toBe(0);
    expect(issue?.businessKey).toBe('inbound_source_ref+event_ref');
    expect(issue?.affectedRowNumbers).toEqual([1, 3]);
    expect(issue?.scopeKey).toContain('mode:UJI');
    expect(issue?.decisionStatus).toBe('ACCEPTED');
    expect(issue?.severity).toBe('ERROR');
  });

  it('memberi identity berbeda pada duplicate batch dan committed snapshot yang overlap', async () => {
    const input = fixtureInput('COMMITMENT');
    const firstRow = input.rows[0];
    const secondRow = input.rows[1];
    expect(firstRow).toBeDefined();
    expect(secondRow).toBeDefined();
    const duplicatedRows = [
      { ...firstRow!, component: 'commitment-source' },
      {
        ...secondRow!,
        component: 'commitment-source',
        normalized: {
          ...secondRow!.normalized,
          inbound_source_ref: firstRow!.normalized.inbound_source_ref,
          event_ref: firstRow!.normalized.event_ref,
        },
      },
    ] as typeof input.rows;
    const committedSnapshot: ReferenceSnapshot = {
      ...referenceSnapshot,
      commitments: [{
        inboundSourceRef: firstRow!.normalized.inbound_source_ref,
        eventRef: firstRow!.normalized.event_ref,
        eventType: 'INITIAL',
        eventAt: '2026-11-09T08:00:00+07:00',
        committed: true,
        warehouseId: input.warehouseId,
        mode: 'UJI',
      }],
    };

    const result = await service.validate({
      ...replaceRows(input, duplicatedRows),
      referenceSnapshot: committedSnapshot,
    });
    const repeatedResult = await service.validate({
      ...replaceRows(input, duplicatedRows),
      referenceSnapshot: committedSnapshot,
    });
    const duplicateFindings = result.issues.filter((issue) => issue.code === 'DUPLICATE_SOURCE');

    expect(duplicateFindings).toHaveLength(2);
    expect(new Set(duplicateFindings.map((issue) => issue.id)).size).toBe(2);
    expect(duplicateFindings.map((issue) => issue.diagnosticOrigin)).toEqual(expect.arrayContaining(['CURRENT_BATCH', 'COMMITTED_SNAPSHOT']));
    expect(duplicateFindings.map((issue) => issue.id)).toEqual(repeatedResult.issues
      .filter((issue) => issue.code === 'DUPLICATE_SOURCE')
      .map((issue) => issue.id));
    expect(result.warningCount).toBe(0);
    expect(result.errorCount).toBeGreaterThan(0);
    expect(result.status).toBe('INVALID');
  });

  it('melaporkan event_ref yang berulang terhadap committed snapshot sebagai error', async () => {
    const input = fixtureInput('COMMITMENT');
    const snapshot = {
      ...referenceSnapshot,
      commitments: [{
        inboundSourceRef: 'UJI-IN-001', eventRef: 'UJI-COM-001', eventType: 'INITIAL' as const,
        eventAt: '2026-11-10T08:00:00+07:00', committed: true,
        warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI' as const,
      }],
    };
    const result = await service.validate({ ...input, referenceSnapshot: snapshot });
    const issue = result.issues.find((entry) => entry.code === 'DUPLICATE_SOURCE');
    expect(result.status).toBe('INVALID');
    expect(result.errorCount).toBeGreaterThan(0);
    expect(result.warningCount).toBe(0);
    expect(issue).toMatchObject({
      severity: 'ERROR', decisionStatus: 'ACCEPTED',
      businessKey: 'inbound_source_ref+event_ref', affectedRowNumbers: [1],
    });
  });

  it('menghasilkan issue id committed-duplicate deterministik', async () => {
    const input = fixtureInput('COMMITMENT');
    const snapshot = {
      ...referenceSnapshot,
      commitments: [{
        inboundSourceRef: 'UJI-IN-001', eventRef: 'UJI-COM-001', eventType: 'INITIAL' as const,
        eventAt: '2026-11-10T08:00:00+07:00', committed: true,
        warehouseId: '00000000-0000-4000-8000-000000000001', mode: 'UJI' as const,
      }],
    };
    const first = await service.validate({ ...input, referenceSnapshot: snapshot });
    const second = await service.validate({ ...input, referenceSnapshot: snapshot });
    expect(first.issues.map((issue) => issue.id)).toEqual(second.issues.map((issue) => issue.id));
  });

  it('menolak duplicate source_ref EXPECTED pada scope UJI', async () => {
    const input = fixtureInput('EXPECTED');
    const duplicate = { ...input.rows[0], rowNumber: 3 };
    const result = await service.validate(replaceRows(input, [...input.rows, duplicate]));
    const issue = result.issues.find((entry) => entry.code === 'DUPLICATE_SOURCE');
    expect(issue?.severity).toBe('ERROR');
    expect(issue?.decisionStatus).toBe('ACCEPTED');
    expect(result.errorCount).toBeGreaterThan(0);
    expect(result.status).toBe('INVALID');
  });

  it('menolak CHANGE tanpa INITIAL batch maupun committed', async () => {
    const input = fixtureInput('COMMITMENT');
    const change = input.rows[1];
    const result = await service.validate(replaceRows(input, change ? [{ ...change, rowNumber: 1 }] : []));
    expect(result.issues.some((issue) => issue.code === 'INVALID_FILE' && issue.field === 'event_type')).toBe(true);
  });

  it('menolak inbound COMMITMENT yang belum committed pada snapshot scope', async () => {
    const input = fixtureInput('COMMITMENT');
    const snapshot = { ...referenceSnapshot, expected: referenceSnapshot.expected.map((item) => item.sourceRef === 'UJI-IN-001' ? { ...item, committed: false } : item) };
    const result = await service.validate({ ...input, referenceSnapshot: snapshot });
    expect(result.issues.some((issue) => issue.code === 'MISSING_REFERENCE' && issue.field === 'inbound_source_ref')).toBe(true);
  });

  it('menolak UOM RECEIVING yang berbeda dari EXPECTED committed', async () => {
    const input = fixtureInput('RECEIVING');
    const rows = input.rows.map((row, index) => index === 0 ? { ...row, normalized: { ...row.normalized, uom: 'G' } } : row) as typeof input.rows;
    const result = await service.validate(replaceRows(input, rows));
    expect(result.issues.some((issue) => issue.code === 'INVALID_FILE' && issue.field === 'uom')).toBe(true);
  });

  it('menolak closing RECEIVING tanpa closing_reference', async () => {
    const input = fixtureInput('RECEIVING');
    const rows = input.rows.map((row, index) => index === 1 ? { ...row, normalized: { ...row.normalized, closing_reference: null } } : row) as typeof input.rows;
    const result = await service.validate(replaceRows(input, rows));
    expect(result.issues.some((issue) => issue.code === 'INVALID_CLOSING')).toBe(true);
  });

  it('menolak duplicate event_ref RECEIVING lintas baris', async () => {
    const input = fixtureInput('RECEIVING');
    const duplicate = { ...input.rows[1], rowNumber: 3, normalized: { ...input.rows[1]?.normalized, event_ref: input.rows[0]?.normalized.event_ref } };
    const result = await service.validate(replaceRows(input, [...input.rows, duplicate] as typeof input.rows));
    const issue = result.issues.find((entry) => entry.code === 'DUPLICATE_SOURCE' && entry.businessKey === 'inbound_source_ref+event_ref');
    expect(issue).toMatchObject({ severity: 'ERROR', decisionStatus: 'ACCEPTED' });
    expect(result.status).toBe('INVALID');
    expect(result.errorCount).toBeGreaterThan(0);
  });

  it('menolak STOCK tanpa cutoff_id', async () => {
    const input = fixtureInput('STOCK');
    const result = await service.validate({ ...input, metadata: { ...input.metadata, cutoff_id: null } });
    expect(result.issues.some((issue) => issue.code === 'INVALID_FILE' && issue.field === 'cutoff_id')).toBe(true);
  });

  it('membedakan COUNT nol dihitung dari COUNT yang belum dihitung', async () => {
    const input = fixtureInput('COUNT');
    const result = await service.validate(input);
    expect(result.status).toBe('VALID');
    expect(result.issues.some((issue) => issue.code === 'NOT_COUNTED_VALUE')).toBe(false);
    expect(input.rows[0]?.normalized.physical_quantity).toBe('0.000000');
    expect(input.rows[1]?.normalized.physical_quantity).toBeNull();
  });

  it('menolak COUNT belum dihitung dengan nilai terisi', async () => {
    const input = fixtureInput('COUNT');
    const rows = input.rows.map((row, index) => index === 1 ? { ...row, normalized: { ...row.normalized, physical_quantity: '0.000000' } } : row) as typeof input.rows;
    const result = await service.validate(replaceRows(input, rows));
    expect(result.issues.some((issue) => issue.code === 'NOT_COUNTED_VALUE')).toBe(true);
  });

  it('menolak COUNT yang ditandai dihitung tetapi memiliki quantity null', async () => {
    const input = fixtureInput('COUNT');
    const rows = input.rows.map((row, index) => index === 0 ? { ...row, normalized: { ...row.normalized, physical_quantity: null } } : row) as typeof input.rows;
    const result = await service.validate(replaceRows(input, rows));
    expect(result.issues.some((issue) => issue.code === 'INVALID_FILE' && issue.field === 'physical_quantity')).toBe(true);
  });

  it('menginvalidasi fingerprint saat setiap dependency validasi berubah', async () => {
    const input = fixtureInput('EXPECTED');
    const first = await service.validate(input);
    const changedRows = input.rows.map((row, index) => index === 0 ? { ...row, normalized: { ...row.normalized, expected_quantity: '11.000000' } } : row) as typeof input.rows;
    const changedSnapshotVersion = { ...referenceSnapshot, version: 'uji-reference-snapshot-2' };
    const changedSnapshotContent = { ...referenceSnapshot, materials: referenceSnapshot.materials.map((item) => item.code === 'UJI-MAT-01' ? { ...item, uom: 'L' } : item) };
    const variants = [
      { ...input, rows: changedRows },
      { ...input, sourceHash: 'different-source-hash' },
      { ...input, metadata: { ...input.metadata, source_reference: 'UJI-SRC-CHANGED' } },
      { ...input, warehouseId: '00000000-0000-4000-8000-000000000099' },
      { ...input, mode: 'ACTUAL' as const, metadata: { ...input.metadata, mode: 'ACTUAL' as const } },
      { ...input, metadata: { ...input.metadata, cutoff_id: '00000000-0000-4000-8000-000000000099' } },
      { ...input, contractVersion: 'future-0.2' },
      { ...input, validationVersion: 'srs34-business-validator-phase-a-0.2' },
      { ...input, referenceSnapshot: changedSnapshotVersion },
      { ...input, referenceSnapshot: changedSnapshotContent },
    ];
    const results = await Promise.all(variants.map((variant) => service.validate(variant)));
    expect(results.every((result) => result.fingerprint !== first.fingerprint)).toBe(true);
  });

  it('memuat reference snapshot melalui repository interface saat snapshot tidak diberikan', async () => {
    let readCount = 0;
    const injected = createImportValidationService({
      repository: {
        readReferenceSnapshot: async () => {
          readCount += 1;
          return { ...referenceSnapshot, expected: [] };
        },
      },
      referenceResolver: snapshotReferenceResolver,
    });
    const { referenceSnapshot: _snapshot, ...input } = fixtureInput('EXPECTED');
    const result = await injected.validate(input);
    expect(readCount).toBe(1);
    expect(result.status).toBe('VALID');
  });

  it('mengurutkan issue secara deterministik tanpa mengandalkan urutan input', async () => {
    const input = fixtureInput('EXPECTED');
    const first = { ...input.rows[0], normalized: { ...input.rows[0]?.normalized, material_code: 'NO-REF-A' } };
    const second = { ...input.rows[1], normalized: { ...input.rows[1]?.normalized, supplier_code: 'NO-REF-B' } };
    const forward = await service.validate(replaceRows(input, [first, second] as typeof input.rows));
    const reversed = await service.validate(replaceRows(input, [second, first] as typeof input.rows));
    expect(forward.issues.map((issue) => issue.id)).toEqual(reversed.issues.map((issue) => issue.id));
  });

  it('memisahkan warning dari error dan menjaga struktur inti ValidationIssue', async () => {
    const input = fixtureInput('EXPECTED');
    const result = await service.validate({ ...input, referenceSnapshot: {
      ...referenceSnapshot, expected: [], materials: referenceSnapshot.materials.map((row) => ({ ...row, uom: '' })),
    } });
    expect(result.warningCount).toBeGreaterThan(0);
    expect(result.errorCount).toBe(0);
    for (const issue of result.issues) {
      expect(issue).toEqual(expect.objectContaining({ id: expect.any(String), severity: expect.stringMatching(/^(ERROR|WARNING)$/), code: expect.any(String), message: expect.any(String) }));
    }
  });

  it('menolak versi dan field kontrak yang belum dikenal secara fail-closed', async () => {
    const input = fixtureInput('EXPECTED');
    const rows = input.rows.map((row) => ({ ...row, normalized: { ...row.normalized, future_contract_field: 'value' } })) as typeof input.rows;
    const result = await service.validate({ ...input, contractVersion: 'future-0.2', rows });
    expect(result.status).toBe('INVALID');
    expect(result.issues.filter((issue) => issue.code === 'INVALID_FILE').length).toBeGreaterThanOrEqual(2);
  });

  it('tidak mengaktifkan ACTUAL', async () => {
    const input = fixtureInput('EXPECTED');
    const result = await service.validate({ ...input, mode: 'ACTUAL', metadata: { ...input.metadata, mode: 'ACTUAL' } });
    expect(result.status).toBe('INVALID');
    expect(result.issues.some((issue) => issue.code === 'MODE_MISMATCH')).toBe(true);
  });

  it('menandai ambiguity satu material dengan lebih dari satu UOM pada STOCK', async () => {
    const input = fixtureInput('STOCK');
    const extra = { ...input.rows[0], rowNumber: 3, normalized: { ...input.rows[0]?.normalized, uom: 'L' } };
    const result = await service.validate(replaceRows(input, [...input.rows, extra] as typeof input.rows));
    const issue = result.issues.find((entry) => entry.code === 'AMBIGUOUS_PAIR');
    expect(issue?.decisionStatus).toBe('ACCEPTED');
    expect(issue?.severity).toBe('ERROR');
    expect(result.status).toBe('INVALID');
    expect(result.errorCount).toBe(1);
    expect(issue?.affectedRowNumbers).toEqual([1, 3]);
  });

  it('menolak duplicate STOCK key', async () => {
    const input = fixtureInput('STOCK');
    const duplicate = { ...input.rows[0], rowNumber: 3 };
    const result = await service.validate(replaceRows(input, [...input.rows, duplicate] as typeof input.rows));
    const issue = result.issues.find((entry) => entry.code === 'DUPLICATE_SOURCE');
    expect(issue).toMatchObject({ severity: 'ERROR', decisionStatus: 'ACCEPTED' });
    expect(result.status).toBe('INVALID');
    expect(result.errorCount).toBeGreaterThan(0);
  });

  it('menolak duplicate COUNT key', async () => {
    const input = fixtureInput('COUNT');
    const duplicate = { ...input.rows[0], rowNumber: 3 };
    const result = await service.validate(replaceRows(input, [...input.rows, duplicate] as typeof input.rows));
    const issue = result.issues.find((entry) => entry.code === 'DUPLICATE_SOURCE');
    expect(issue).toMatchObject({ severity: 'ERROR', decisionStatus: 'ACCEPTED' });
    expect(result.status).toBe('INVALID');
    expect(result.errorCount).toBeGreaterThan(0);
  });

  it('menjaga status batch tetap konsisten dengan errorCount dan warningCount', async () => {
    const input = fixtureInput('EXPECTED');
    const invalidRows = input.rows.map((row, index) => index === 0
      ? { ...row, normalized: { ...row.normalized, material_code: 'NO-SUCH-MATERIAL' } }
      : row) as typeof input.rows;
    const invalid = await service.validate(replaceRows(input, invalidRows));
    const warningOnly = await service.validate({ ...input, referenceSnapshot: {
      ...referenceSnapshot, expected: [], materials: referenceSnapshot.materials.map((row) => ({ ...row, uom: '' })),
    } });
    expect(invalid.errorCount).toBeGreaterThan(0);
    expect(invalid.status).toBe('INVALID');
    expect(warningOnly.errorCount).toBe(0);
    expect(warningOnly.warningCount).toBeGreaterThan(0);
    expect(warningOnly.status).toBe('VALID');
  });
});
