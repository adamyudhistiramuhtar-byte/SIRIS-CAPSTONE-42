import { jakartaBusinessDate } from '../../shared/business-time.js';
import { readInventoryBasis } from '../inventory/inventory-basis.js';
import { inboundInstantMicros } from '../inbound/inbound-time.js';
import { canReplaceReceipt } from '../inbound/inbound-correction.js';
import { isStockSupport, stockEvidenceComponents, stockRowShape } from './stock-components.js';
import { normalizedRowSchemas, normalizedRowShapes } from './normalized-row-schemas.js';
import { computeValidationFingerprint } from './fingerprint.js';
import { findDuplicateGroups } from './duplicate-detection.js';
import { buildIssue, orderIssues } from './issue-builder.js';
import { snapshotReferenceResolver } from './reference-resolver.js';
import type {
  BusinessValidationIssue,
  DecisionStatus,
  ImportKind,
  ImportReferenceResolver,
  ImportValidationInput,
  ImportValidationRepository,
  ImportValidationResult,
  LookupResult,
  NormalizedRowsByKind,
  ReferenceLookupContext,
  ReferenceSnapshot,
  ValidationScope,
} from './types.js';

const SUPPORTED_CONTRACT_VERSION = 'proposed-0.1';

const metadataFields = [
  'kind', 'warehouse_id', 'mode', 'contract_version', 'source_name', 'source_reference', 'source_timezone', 'cutoff_id', 'inventory_basis',
];

const emptySnapshot: ReferenceSnapshot = {
  version: 'no-reference-snapshot',
  materials: [],
  suppliers: [],
  expected: [],
  commitments: [],
  cutoffs: [],
};

export interface ImportValidationServiceDependencies {
  repository: ImportValidationRepository;
  referenceResolver?: ImportReferenceResolver;
}

export class ReferenceSnapshotUnavailableError extends Error {
  constructor() {
    super('Snapshot referensi tidak tersedia untuk validasi.');
    this.name = 'ReferenceSnapshotUnavailableError';
  }
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function referenceCode(result: LookupResult<unknown>): string | null {
  switch (result.status) {
    case 'NOT_FOUND':
    case 'NOT_COMMITTED': return 'MISSING_REFERENCE';
    case 'WAREHOUSE_MISMATCH': return 'WAREHOUSE_MISMATCH';
    case 'MODE_MISMATCH': return 'MODE_MISMATCH';
    case 'AMBIGUOUS': return 'AMBIGUOUS_PAIR';
    case 'FOUND': return null;
  }
}

function referenceMessage(code: string): string {
  switch (code) {
    case 'WAREHOUSE_MISMATCH': return 'Referensi tidak berada pada gudang batch.';
    case 'MODE_MISMATCH': return 'Referensi tidak berada pada mode batch.';
    case 'AMBIGUOUS_PAIR': return 'Referensi memiliki lebih dari satu kandidat pada scope batch.';
    default: return 'Referensi yang diwajibkan tidak tersedia atau belum committed pada scope UJI.';
  }
}

function snapshotForFingerprint(snapshot: ReferenceSnapshot | undefined): ReferenceSnapshot {
  return snapshot ?? emptySnapshot;
}

export function createImportValidationService(dependencies: ImportValidationServiceDependencies) {
  const resolver = dependencies.referenceResolver ?? snapshotReferenceResolver;

  async function validate<K extends ImportKind>(input: ImportValidationInput<K>): Promise<ImportValidationResult> {
    const scope: ValidationScope = { warehouseId: input.warehouseId, mode: input.mode };
    const lookupContext: ReferenceLookupContext = {
      batchId: input.batchId,
      kind: input.kind,
      warehouseId: input.warehouseId,
      mode: input.mode,
    };
    let snapshot = input.referenceSnapshot;
    if (!snapshot && input.mode === 'UJI') {
      try {
        snapshot = await dependencies.repository.readReferenceSnapshot(lookupContext);
      } catch {
        throw new ReferenceSnapshotUnavailableError();
      }
    }
    const referenceSnapshot = snapshotForFingerprint(snapshot);
    const issues: BusinessValidationIssue[] = [];

    const addIssue = (issue: {
      code: string;
      severity?: 'ERROR' | 'WARNING';
      decisionStatus?: DecisionStatus;
      message: string;
      reason: string;
      rowNumbers?: readonly number[];
      field?: string;
      businessKey?: string;
      businessKeyValue?: string;
      component?: string;
      diagnosticOrigin?: 'CURRENT_BATCH' | 'COMMITTED_SNAPSHOT';
    }): void => {
      issues.push(buildIssue({
        batchId: input.batchId,
        kind: input.kind,
        warehouseId: input.warehouseId,
        mode: input.mode,
        ...issue,
        severity: issue.severity ?? 'ERROR',
        decisionStatus: issue.decisionStatus ?? 'PROPOSED',
      }));
    };

    if (input.mode !== 'UJI') {
      addIssue({ code: 'MODE_MISMATCH', message: 'Validasi Fase A hanya menerima mode UJI.', reason: 'ACTUAL belum diaktifkan.' });
    }
    if (input.contractVersion !== SUPPORTED_CONTRACT_VERSION) {
      addIssue({ code: 'INVALID_FILE', field: 'contract_version', message: 'Versi kontrak tidak didukung oleh validator Fase A.', reason: 'Hanya kontrak UJI proposed-0.1 yang dibatasi untuk fase ini.' });
    }
    if (referenceSnapshot.version.trim().length === 0) {
      addIssue({ code: 'MISSING_REFERENCE', message: 'Versi snapshot referensi tidak tersedia.', reason: 'Snapshot referensi harus memiliki versi eksplisit.' });
    }
    if (input.metadata.kind !== input.kind) {
      addIssue({ code: 'INVALID_FILE', field: 'kind', message: 'Jenis metadata tidak sama dengan jenis batch.', reason: 'Konteks batch dan metadata harus konsisten.' });
    }
    if (input.metadata.warehouse_id !== input.warehouseId) {
      addIssue({ code: 'WAREHOUSE_MISMATCH', field: 'warehouse_id', message: 'Gudang metadata tidak sama dengan gudang batch.', reason: 'Semua baris harus berada pada scope gudang batch.' });
    }
    if (input.metadata.mode !== input.mode) {
      addIssue({ code: 'MODE_MISMATCH', field: 'mode', message: 'Mode metadata tidak sama dengan mode batch.', reason: 'Mode harus eksplisit dan konsisten.' });
    }
    if (input.metadata.contract_version !== input.contractVersion) {
      addIssue({ code: 'INVALID_FILE', field: 'contract_version', message: 'Versi kontrak metadata tidak sama dengan versi batch.', reason: 'Konteks kontrak harus konsisten.' });
    }

    for (const key of Object.keys(input.metadata)) {
      if (!metadataFields.includes(key)) {
        addIssue({ code: 'INVALID_FILE', field: key, message: 'Metadata memuat field kontrak yang belum dikenal.', reason: 'Field kontrak baru harus ditinjau sebelum digunakan.' });
      }
    }

    if (!input.batchId || !input.sourceHash || !input.validationVersion) {
      addIssue({ code: 'INVALID_FILE', message: 'Konteks validasi batch tidak lengkap.', reason: 'Batch, source hash, dan versi validator wajib eksplisit.' });
    }
    if (input.rows.length === 0) {
      addIssue({ code: 'INVALID_FILE', message: 'Batch tidak memiliki baris normalized.', reason: 'Validator bisnis membutuhkan minimal satu baris hasil normalisasi.' });
    }

    const rowRecords: Array<{ rowNumber: number; component: string; normalized: Record<string, unknown> }> = [];
    for (const row of input.rows) {
      const normalized = objectRecord(row.normalized);
      const component = row.component ?? 'file';
      if (!Number.isSafeInteger(row.rowNumber) || row.rowNumber < 1 || !normalized) {
        addIssue({ code: 'INVALID_FILE', rowNumbers: [row.rowNumber], component, message: 'Baris normalized tidak dapat diproses.', reason: 'Batas menerima hasil structural validation saja.' });
        continue;
      }
      const schema = input.kind === 'STOCK' ? stockRowShape(component) :
        input.kind === 'RECEIVING' && normalized.inspection !== undefined ? normalizedRowSchemas.RECEIVING : normalizedRowShapes[input.kind];
      const shape = schema?.safeParse(normalized);
      if (!shape) {
        addIssue({ code: 'INVALID_FILE', rowNumbers: [row.rowNumber], component,
          message: 'Komponen sumber stok tidak dikenal.', reason: 'Gunakan komponen dengan mapping UJI yang tersedia.' });
        continue;
      }
      if (!shape.success) {
        const field = shape.error.issues[0]?.path[0];
        addIssue({ code: 'INVALID_FILE', rowNumbers: [row.rowNumber], component,
          field: typeof field === 'string' ? field : undefined,
          message: 'Format atau nilai baris normalized tidak sah.', reason: 'Baris wajib mengikuti kontrak parsing dan presisi penyimpanan.' });
        continue;
      }
      rowRecords.push({ rowNumber: row.rowNumber, component, normalized });
    }

    const resolveIssue = (result: LookupResult<unknown>, rowNumber: number, field: string, component?: string): string | null => {
      const code = referenceCode(result);
      if (!code) return null;
      addIssue({
        code,
        rowNumbers: [rowNumber],
        field, component,
        message: referenceMessage(code),
        reason: 'Lookup dibatasi ke snapshot dengan gudang dan mode batch.',
      });
      return code;
    };

    const inventoryBasis = readInventoryBasis(input.metadata, input.kind);
    const checkCutoff = (): void => {
      const cutoffId = typeof input.metadata.cutoff_id === 'string' ? input.metadata.cutoff_id : '';
      if (!cutoffId) {
        addIssue({ code: 'INVALID_FILE', field: 'cutoff_id', message: 'Batch STOCK/COUNT membutuhkan cutoff UJI.', reason: 'DOC-08 mewajibkan cutoff_id untuk STOCK dan COUNT.' });
        return;
      }
      const result = resolver.findCutoff(referenceSnapshot, cutoffId, scope);
      if (resolveIssue(result, 1, 'cutoff_id')) return;
      if (result.status === 'FOUND' && result.value.status !== 'SIMULATED') {
        addIssue({ code: 'CUTOFF_MISMATCH', field: 'cutoff_id', message: 'Cutoff UJI harus berstatus SIMULATED.', reason: 'Keputusan D-02 menetapkan UJI=SIMULATED.', decisionStatus: 'ACCEPTED' });
      }
      if (result.status === 'FOUND' && result.value.businessDate && inventoryBasis &&
          jakartaBusinessDate(new Date(inventoryBasis.effective_at)) !== result.value.businessDate) {
        addIssue({ code: 'CUTOFF_MISMATCH', field: 'inventory_basis',
          message: 'Tanggal efektif skenario UJI berada di luar tanggal bisnis cutoff.',
          reason: 'Basis simulasi diikat ke cutoff yang sama dalam Asia/Jakarta.' });
      }
      if (inventoryBasis?.supersedes_revision && referenceSnapshot.inventoryReplacement !== 'ACTIVE') {
        addIssue({ code: 'DUPLICATE_SOURCE', field: 'inventory_basis',
          message: 'Revisi yang digantikan belum committed atau sudah memiliki pengganti.',
          reason: 'Riwayat revisi memakai satu penerus untuk setiap sumber dalam scope yang sama.' });
      }
    };

    const checkMaterial = (code: string | null, uom: string | null, rowNumber: number, component: string): void => {
      if (!code) return;
      const result = resolver.findMaterial(referenceSnapshot, code, scope);
      if (resolveIssue(result, rowNumber, 'material_code', component)) return;
      if (result.status === 'FOUND' && uom && result.value.uom !== uom) {
        addIssue({ code: 'INVALID_FILE', rowNumbers: [rowNumber], component, field: 'uom', severity: 'WARNING', decisionStatus: 'SOURCE REQUIRED', message: 'UOM belum dapat dipastikan terhadap mapping sumber yang disetujui.', reason: 'Kode canonical UOM dan pemetaan header masih memerlukan sumber/keputusan.' });
      }
    };

    if (referenceSnapshot.existingSource) {
      addIssue({ code: 'DUPLICATE_SOURCE', diagnosticOrigin: 'COMMITTED_SNAPSHOT', field: 'source_reference',
        message: referenceSnapshot.existingSource === 'DUPLICATE'
          ? 'Sumber inventory yang sama sudah committed.'
          : 'Identitas sumber inventory sudah committed dengan konten berbeda.',
        reason: 'Batch committed tidak ditimpa oleh impor baru.' });
    }

    if (input.kind === 'EXPECTED') {
      const rows = rowRecords.map((row) => ({ ...row, payload: row.normalized as unknown as NormalizedRowsByKind['EXPECTED'] }));
      for (const row of rows) {
        checkMaterial(row.payload.material_code, row.payload.uom, row.rowNumber, row.component);
        resolveIssue(resolver.findSupplier(referenceSnapshot, row.payload.supplier_code, scope), row.rowNumber, 'supplier_code');
        if (row.payload.source_ref !== input.expectedReleaseCorrectionRef &&
            resolver.findCommittedExpected(referenceSnapshot, row.payload.source_ref, scope).status === 'FOUND') {
          addIssue({ code: 'DUPLICATE_SOURCE', diagnosticOrigin: 'COMMITTED_SNAPSHOT',
            rowNumbers: [row.rowNumber], component: row.component, field: 'source_ref',
            message: 'Referensi EXPECTED sudah tersimpan pada scope ini.', reason: 'Writer dan database menegakkan kunci referensi unik.' });
        }
      }
      for (const duplicate of findDuplicateGroups(rows, (row) => row.payload.source_ref)) {
        addIssue({
          code: 'DUPLICATE_SOURCE', decisionStatus: 'ACCEPTED',
          rowNumbers: duplicate.rows.map((row) => row.rowNumber), businessKey: 'source_ref', businessKeyValue: duplicate.key,
          component: duplicate.rows[0]?.component,
          message: 'Kunci EXPECTED berulang pada batch UJI.',
          reason: 'source_ref harus unik di gudang dan mode batch.',
        });
      }
    }

    if (input.kind === 'COMMITMENT') {
      const rows = rowRecords.map((row) => ({ ...row, payload: row.normalized as unknown as NormalizedRowsByKind['COMMITMENT'] }));
      const byInbound = new Map<string, typeof rows>();
      for (const row of rows) {
        resolveIssue(resolver.findCommittedExpected(referenceSnapshot, row.payload.inbound_source_ref, scope), row.rowNumber, 'inbound_source_ref');
        const group = byInbound.get(row.payload.inbound_source_ref) ?? [];
        group.push(row);
        byInbound.set(row.payload.inbound_source_ref, group);
      }
      for (const duplicate of findDuplicateGroups(rows, (row) => JSON.stringify([row.payload.inbound_source_ref, row.payload.event_ref]))) {
        addIssue({
          code: 'DUPLICATE_SOURCE', decisionStatus: 'ACCEPTED', rowNumbers: duplicate.rows.map((row) => row.rowNumber),
          diagnosticOrigin: 'CURRENT_BATCH',
          businessKey: 'inbound_source_ref+event_ref', businessKeyValue: duplicate.key,
          component: duplicate.rows[0]?.component,
          message: 'Kunci event COMMITMENT berulang pada batch UJI.',
          reason: 'event_ref harus unik untuk inbound dan jenis event yang sama.',
        });
      }
      for (const [inboundSourceRef, inboundRows] of byInbound) {
        if (referenceSnapshot.receipts?.some((event) => event.inboundSourceRef === inboundSourceRef &&
          event.warehouseId === scope.warehouseId && event.mode === scope.mode && event.isClosing)) {
          addIssue({ code: 'INVALID_CLOSING', field: 'inbound_source_ref',
            rowNumbers: inboundRows.map((row) => row.rowNumber), component: inboundRows[0].component,
            message: 'Komitmen tidak dapat ditambah setelah inbound ditutup.', reason: 'Closing menghentikan mutasi biasa meski waktu event dimundurkan.' });
        }
        const committed = resolver.findCommittedCommitments(referenceSnapshot, inboundSourceRef, scope);
        if (committed.status !== 'FOUND' && committed.status !== 'NOT_FOUND' && committed.status !== 'NOT_COMMITTED') {
          resolveIssue(committed as LookupResult<unknown>, inboundRows[0]?.rowNumber ?? 1, 'inbound_source_ref');
        }
        const committedEventRefs = new Set(committed.status === 'FOUND' ? committed.value.map((event) => event.eventRef) : []);
        const committedConflicts = new Map<string, typeof inboundRows>();
        for (const row of inboundRows) {
          if (!committedEventRefs.has(row.payload.event_ref)) continue;
          const key = JSON.stringify([row.payload.inbound_source_ref, row.payload.event_ref]);
          const group = committedConflicts.get(key) ?? [];
          group.push(row);
          committedConflicts.set(key, group);
        }
        for (const [key, rowsWithCommittedDuplicate] of committedConflicts) {
          addIssue({
            code: 'DUPLICATE_SOURCE', decisionStatus: 'ACCEPTED',
            diagnosticOrigin: 'COMMITTED_SNAPSHOT',
            rowNumbers: rowsWithCommittedDuplicate.map((row) => row.rowNumber),
            businessKey: 'inbound_source_ref+event_ref', businessKeyValue: key,
            component: rowsWithCommittedDuplicate[0]?.component,
            message: 'Event COMMITMENT sudah tersimpan.',
            reason: 'Baris committed dipertahankan dan tidak ditimpa.',
          });
        }
        const committedInitials = committed.status === 'FOUND'
          ? committed.value.filter((event) => event.eventType === 'INITIAL')
          : [];
        const batchInitials = inboundRows.filter((row) => row.payload.event_type === 'INITIAL');
        if (committedInitials.length + batchInitials.length > 1 && batchInitials.length > 0) {
          addIssue({ code: 'INVALID_FILE', field: 'event_type', component: batchInitials[0].component,
            rowNumbers: batchInitials.map((row) => row.rowNumber),
            message: 'Inbound hanya dapat memiliki satu INITIAL.', reason: 'Database menegakkan satu INITIAL per inbound.' });
        }
        const initialIndex = inboundRows.findIndex((row) => row.payload.event_type === 'INITIAL');
        const allInitials = [
          ...committedInitials.map((event) => ({ at: event.eventAt, rowNumber: 0 })),
          ...batchInitials.map((row) => ({ at: row.payload.event_at, rowNumber: row.rowNumber })),
        ];
        for (const row of inboundRows.filter((candidate) => candidate.payload.event_type === 'CHANGE')) {
          if (allInitials.length === 0 || (committedInitials.length === 0 && inboundRows.indexOf(row) < initialIndex)) {
            addIssue({ code: 'INVALID_FILE', rowNumbers: [row.rowNumber], field: 'event_type', message: 'CHANGE tidak memiliki INITIAL committed atau dalam batch.', reason: 'Validator tidak menyintesis event INITIAL yang hilang.' });
          } else {
            const changeAt = inboundInstantMicros(row.payload.event_at)!;
            if (!allInitials.some((initial) => {
              const at = inboundInstantMicros(initial.at);
              return at !== null && at <= changeAt;
            })) {
              addIssue({ code: 'INVALID_FILE', rowNumbers: [row.rowNumber], field: 'event_at', message: 'Timestamp CHANGE mendahului INITIAL pada konteks UJI.', reason: 'Timestamp ber-offset tersedia; timestamp yang tidak tersedia tidak disintesis.' });
            }
          }
        }
        const orderedRows = [...inboundRows].sort((left, right) => left.rowNumber - right.rowNumber);
        let previousAt = committed.status === 'FOUND' ? committed.value.reduce<bigint | null>((latest, event) => {
          const at = inboundInstantMicros(event.eventAt);
          return at !== null && (latest === null || at > latest) ? at : latest;
        }, null) : null;
        for (const row of orderedRows) {
          const currentAt = inboundInstantMicros(row.payload.event_at);
          if (currentAt !== null && previousAt !== null && currentAt < previousAt) {
            addIssue({ code: 'INVALID_FILE', rowNumbers: [row.rowNumber], field: 'event_at', message: 'Urutan timestamp event tidak konsisten dengan urutan sumber UJI.', reason: 'event_at tersedia untuk memeriksa urutan pada kontrak proposed-0.1.' });
            break;
          }
          if (currentAt !== null) previousAt = currentAt;
        }
      }
    }

    if (input.kind === 'RECEIVING') {
      const rows = rowRecords.map((row) => ({ ...row, payload: row.normalized as unknown as NormalizedRowsByKind['RECEIVING'] }));
      const closedInBatch = new Set<string>();
      const inspectionRefs = new Set(referenceSnapshot.committedInspectionRefs);
      const committedByInbound = new Map<string, NonNullable<ReferenceSnapshot['receipts']>[number][]>();
      for (const event of referenceSnapshot.receipts ?? []) {
        if (event.warehouseId !== scope.warehouseId || event.mode !== scope.mode) continue;
        const group = committedByInbound.get(event.inboundSourceRef) ?? [];
        group.push(event);
        committedByInbound.set(event.inboundSourceRef, group);
      }
      const stagedByInbound = new Map<string, NormalizedRowsByKind['RECEIVING'][]>();
      for (const row of rows) {
        const ref = row.payload.inbound_source_ref;
        const inspectionRef = row.payload.inspection?.inspection_ref;
        if (inspectionRef && inspectionRefs.has(inspectionRef)) {
          addIssue({ code: 'DUPLICATE_SOURCE', rowNumbers: [row.rowNumber], component: row.component, field: 'inspection',
            message: 'Referensi inspeksi sudah digunakan.', reason: 'Referensi inspeksi unik dalam gudang dan mode UJI.' });
        }
        if (inspectionRef) inspectionRefs.add(inspectionRef);
        const committed = committedByInbound.get(ref) ?? [];
        if (committed.some((event) => event.eventRef === row.payload.event_ref)) {
          addIssue({ code: 'DUPLICATE_SOURCE', diagnosticOrigin: 'COMMITTED_SNAPSHOT',
            rowNumbers: [row.rowNumber], component: row.component, field: 'event_ref',
            message: 'Event RECEIVING sudah tersimpan.', reason: 'event_ref harus unik untuk inbound dan jenis event yang sama.' });
        }
        if (closedInBatch.has(ref) || committed.some((event) => event.isClosing)) {
          addIssue({ code: 'INVALID_CLOSING', rowNumbers: [row.rowNumber], component: row.component,
            field: 'inbound_source_ref', message: 'Inbound sudah ditutup.', reason: 'Writer RECEIVING menolak event setelah penutupan.' });
        }
        if (row.payload.is_closing) closedInBatch.add(ref);
        const expected = resolver.findCommittedExpected(referenceSnapshot, row.payload.inbound_source_ref, scope);
        if (resolveIssue(expected, row.rowNumber, 'inbound_source_ref')) continue;
        if (expected.status === 'FOUND') {
          if (expected.value.uom && row.payload.uom !== expected.value.uom) {
            addIssue({ code: 'INVALID_FILE', rowNumbers: [row.rowNumber], field: 'uom', message: 'UOM RECEIVING tidak sama dengan UOM inbound UJI.', reason: 'Konversi UOM otomatis tidak diaktifkan.' });
          }
        }
        const prior = stagedByInbound.get(ref) ?? [];
        const targetRef = row.payload.supersedes_event_ref;
        const correctionAt = row.payload.correction_event_at;
        if (targetRef || correctionAt) {
          const targetCommitted = committed.find((event) => event.eventRef === targetRef);
          const targetStaged = prior.find((event) => event.event_ref === targetRef);
          const target = targetCommitted?.receivedAt ? {
            occurrenceAt: targetCommitted.receivedAt, correctionAt: targetCommitted.correctionAt,
            closing: targetCommitted.isClosing, uom: targetCommitted.uom,
          } : targetStaged ? {
            occurrenceAt: targetStaged.received_at, correctionAt: targetStaged.correction_event_at,
            closing: targetStaged.is_closing, uom: targetStaged.uom,
          } : null;
          const replaced = committed.some((event) => event.supersedesRef === targetRef) ||
            prior.some((event) => event.supersedes_event_ref === targetRef);
          if (!targetRef || !correctionAt || !target || replaced || row.payload.closing_reference !== null ||
              !canReplaceReceipt(target, { occurrenceAt: row.payload.received_at, correctionAt,
                closing: row.payload.is_closing, uom: row.payload.uom })) {
            addIssue({ code: 'INVALID_CORRECTION', rowNumbers: [row.rowNumber], component: row.component,
              field: 'supersedes_event_ref', message: 'Koreksi harus menggantikan receipt aktif yang sah pada inbound yang sama.',
              reason: 'Waktu koreksi harus sesudah event target. Waktu fisik dan UOM target dipertahankan.' });
          }
        }
        if (row.payload.is_closing) {
          const closingAt = inboundInstantMicros(row.payload.received_at)!;
          const priorTimes = [
            ...committed.map((event) => event.correctionAt ?? event.receivedAt),
            ...prior.map((event) => event.correction_event_at ?? event.received_at),
            ...referenceSnapshot.commitments.filter((event) => event.inboundSourceRef === ref && event.committed &&
              event.warehouseId === scope.warehouseId && event.mode === scope.mode).map((event) => event.eventAt),
          ];
          if (priorTimes.some((time) => time && (inboundInstantMicros(time) ?? closingAt) > closingAt)) {
            addIssue({ code: 'INVALID_CLOSING', rowNumbers: [row.rowNumber], component: row.component,
              field: 'received_at', message: 'Closing mendahului event inbound yang diterima.',
              reason: 'Kronologi closing mencakup event receipt, koreksi, dan komitmen sebelumnya.' });
          }
        }
        prior.push(row.payload);
        stagedByInbound.set(ref, prior);
        // Defensive boundary assertion: FixtureSourceAdapter also checks presence structurally.
        if (row.payload.is_closing && (typeof row.payload.closing_reference !== 'string' || row.payload.closing_reference.trim().length === 0)) {
          addIssue({ code: 'INVALID_CLOSING', rowNumbers: [row.rowNumber], field: 'closing_reference', message: 'Receiving penutup membutuhkan closing_reference.', reason: 'Validator memeriksa keberadaan referensi saja; bukti penutup OD-06 belum diverifikasi.' });
        }
      }
      for (const duplicate of findDuplicateGroups(rows, (row) => JSON.stringify([row.payload.inbound_source_ref, row.payload.event_ref]))) {
        addIssue({
          code: 'DUPLICATE_SOURCE', decisionStatus: 'ACCEPTED', rowNumbers: duplicate.rows.map((row) => row.rowNumber),
          businessKey: 'inbound_source_ref+event_ref', businessKeyValue: duplicate.key,
          component: duplicate.rows[0]?.component,
          message: 'Kunci event RECEIVING berulang pada batch UJI.',
          reason: 'event_ref harus unik untuk inbound dan jenis event yang sama.',
        });
      }
    }

    const rejectMixedUom = (rows: Array<{ payload: NormalizedRowsByKind['STOCK' | 'COUNT']; rowNumber: number; component: string }>) => {
      for (const group of findDuplicateGroups(rows, (row) => row.payload.material_code)) {
        if (new Set(group.rows.map((row) => row.payload.uom)).size < 2) continue;
        addIssue({ code: 'AMBIGUOUS_PAIR', decisionStatus: 'ACCEPTED',
          rowNumbers: group.rows.map((row) => row.rowNumber), component: group.rows[0].component,
          businessKey: 'material_code', businessKeyValue: group.key,
          message: 'Material memiliki beberapa UOM pada satu sisi rekonsiliasi.',
          reason: 'Engine rekonsiliasi memerlukan satu baris per material tanpa konversi UOM.' });
      }
    };

    if (input.kind === 'STOCK') {
      checkCutoff();
      const rows = rowRecords.filter((row) => !isStockSupport(row.component))
        .map((row) => ({ ...row, payload: row.normalized as unknown as NormalizedRowsByKind['STOCK'] }));
      const balancePositions = new Set(rows.map((row) => row.rowNumber));
      const support = rowRecords.filter((row) => isStockSupport(row.component));
      if (rows.length === 0) {
        addIssue({ code: 'MISSING_BALANCE', component: 'balance', field: 'system_quantity',
          message: 'Paket stok memerlukan baris saldo.', reason: 'QTY AKHIR adalah sumber saldo.' });
      }
      for (const component of stockEvidenceComponents) {
        if (!support.some((row) => row.component === component)) {
          addIssue({ code: 'OPTIONAL_COMPONENT_MISSING', component, severity: 'WARNING',
            message: 'Komponen pendukung stok tidak disertakan.', reason: 'Saldo tetap bersumber dari QTY AKHIR.' });
        }
      }
      const evidenceKeys = new Set<string>();
      for (const { normalized, component, rowNumber } of support) {
        if (component === 'layout') {
          if (!balancePositions.has(normalized.balance_row_number as number) ||
              (normalized.balance_row_number as number) >= rowNumber) {
            addIssue({ code: 'INVALID_FILE', component, rowNumbers: [rowNumber], field: 'balance_row_number',
              message: 'Penanda layout tidak merujuk ke baris saldo sebelumnya.', reason: 'Lineage layout harus berada dalam paket.' });
          }
          continue;
        }
        const material = normalized.material_code as string;
        checkMaterial(material, normalized.uom as string, rowNumber, component);
        if (component === 'wo' && typeof normalized.inbound_source_ref === 'string') {
          const match = resolver.findCommittedExpected(referenceSnapshot, normalized.inbound_source_ref, scope);
          resolveIssue(match, rowNumber, 'inbound_source_ref', component);
          if (match.status === 'FOUND' && match.value.uom !== normalized.uom) {
            addIssue({ code: 'INVALID_FILE', component, rowNumbers: [rowNumber], field: 'uom',
              message: 'UOM WO berbeda dari inbound sumber.', reason: 'Referensi WO memakai UOM yang sama dengan inbound.' });
          }
        }
        const key = JSON.stringify([component, material, normalized.movement_ref ?? normalized.work_order_ref ?? null]);
        if (evidenceKeys.has(key)) {
          addIssue({ code: 'DUPLICATE_SOURCE', component, rowNumbers: [rowNumber], field: 'material_code',
            message: 'Identitas komponen pendukung stok berulang.', reason: 'Gunakan satu baris per kunci sumber pendukung.' });
        }
        evidenceKeys.add(key);
      }
      for (const row of rows) checkMaterial(row.payload.material_code, row.payload.uom, row.rowNumber, row.component);
      rejectMixedUom(rows);
      for (const duplicate of findDuplicateGroups(rows, (row) => JSON.stringify([row.payload.material_code, row.payload.uom]))) {
        addIssue({
          code: 'DUPLICATE_SOURCE', decisionStatus: 'ACCEPTED', rowNumbers: duplicate.rows.map((row) => row.rowNumber),
          businessKey: 'material_code+uom', businessKeyValue: duplicate.key,
          component: duplicate.rows[0]?.component,
          message: 'Kunci material dan UOM STOCK berulang pada batch UJI.',
          reason: 'Baris saldo harus unik pada snapshot sesuai constraint penyimpanan.',
        });
      }
    }

    if (input.kind === 'COUNT') {
      checkCutoff();
      const rows = rowRecords.map((row) => ({ ...row, payload: row.normalized as unknown as NormalizedRowsByKind['COUNT'] }));
      for (const row of rows) {
        checkMaterial(row.payload.material_code, row.payload.uom, row.rowNumber, row.component);
        // Reassert the COUNT cross-field business invariant; do not parse or coerce the quantity here.
        if (row.payload.is_counted === true && row.payload.physical_quantity === null) {
          addIssue({ code: 'INVALID_FILE', rowNumbers: [row.rowNumber], field: 'physical_quantity', message: 'COUNT yang sudah dihitung harus memiliki physical_quantity.', reason: 'Null tidak diubah menjadi nol.' });
        }
        if (row.payload.is_counted === false && row.payload.physical_quantity !== null) {
          addIssue({ code: 'NOT_COUNTED_VALUE', rowNumbers: [row.rowNumber], field: 'physical_quantity', message: 'COUNT yang belum dihitung harus memiliki physical_quantity null.', reason: 'Nilai fisik terisi tidak dipertahankan saat is_counted=false.' });
        }
      }
      const planned = inventoryBasis?.planned_material_codes;
      if (planned) {
        const included = new Set(planned);
        for (const code of planned) resolveIssue(resolver.findMaterial(referenceSnapshot, code, scope), 1, 'inventory_basis');
        for (const row of rows) {
          if (!included.has(row.payload.material_code)) {
            addIssue({ code: 'INVALID_FILE', rowNumbers: [row.rowNumber], field: 'material_code',
              message: 'Observasi COUNT berada di luar populasi yang dideklarasikan.',
              reason: 'Ruang lingkup observasi harus mengikuti deklarasi sumber UJI.' });
          }
        }
      }
      rejectMixedUom(rows);
      for (const duplicate of findDuplicateGroups(rows, (row) => JSON.stringify([row.payload.material_code, row.payload.uom]))) {
        addIssue({
          code: 'DUPLICATE_SOURCE', decisionStatus: 'ACCEPTED', rowNumbers: duplicate.rows.map((row) => row.rowNumber),
          businessKey: 'material_code+uom', businessKeyValue: duplicate.key,
          component: duplicate.rows[0]?.component,
          message: 'Kunci material dan UOM COUNT berulang pada batch UJI.',
          reason: 'Baris hitung harus unik pada sesi sesuai constraint penyimpanan.',
        });
      }
    }

    const orderedIssues = orderIssues(issues);
    const errorCount = orderedIssues.filter((issue) => issue.severity === 'ERROR').length;
    const warningCount = orderedIssues.filter((issue) => issue.severity === 'WARNING').length;
    const cutoffId = typeof input.metadata.cutoff_id === 'string' ? input.metadata.cutoff_id : null;
    const batchContext = {
      batchId: input.batchId,
      kind: input.kind,
      warehouseId: input.warehouseId,
      mode: input.mode,
      cutoffId,
      contractVersion: input.contractVersion,
      sourceHash: input.sourceHash,
      referenceSnapshotVersion: referenceSnapshot.version,
    };
    const fingerprint = computeValidationFingerprint({
      batchId: input.batchId,
      kind: input.kind,
      warehouseId: input.warehouseId,
      mode: input.mode,
      cutoffId,
      contractVersion: input.contractVersion,
      sourceHash: input.sourceHash,
      validationVersion: input.validationVersion,
      metadata: input.metadata,
      rows: input.rows,
      referenceSnapshot,
    });

    return {
      status: errorCount === 0 ? 'VALID' : 'INVALID',
      statusContractStatus: 'PROPOSED',
      errorCount,
      warningCount,
      rowCount: input.rows.length,
      issues: orderedIssues,
      validationVersion: input.validationVersion,
      issueIdentityStatus: 'PROPOSED',
      fingerprint,
      fingerprintStatus: 'PROPOSED',
      batchContext,
    };
  }

  return { validate };
}
