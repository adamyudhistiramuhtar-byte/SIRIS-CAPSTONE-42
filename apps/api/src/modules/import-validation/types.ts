import type { ImportKind } from '@siris/contracts';

export { IMPORT_KINDS as importKinds, type ImportKind } from '@siris/contracts';
export type ValidationMode = 'UJI' | 'ACTUAL';
export type ValidationSeverity = 'ERROR' | 'WARNING';
export type DecisionStatus = 'ACCEPTED' | 'PROPOSED' | 'OPEN DECISION' | 'SOURCE REQUIRED';
export type ValidationDiagnosticOrigin = 'CURRENT_BATCH' | 'COMMITTED_SNAPSHOT';

export interface ExpectedRow {
  source_ref: string;
  material_code: string;
  supplier_code: string;
  uom: string;
  requested_date: string;
  expected_quantity: string;
  release_date?: string | null;
  order_date?: string | null;
  po_ref?: string | null;
  line_ref?: string | null;
}

export interface CommitmentRow {
  inbound_source_ref: string;
  event_ref: string;
  event_type: 'INITIAL' | 'CHANGE';
  promised_date: string;
  event_at: string;
}

export interface ReceivingRow {
  inbound_source_ref: string;
  event_ref: string;
  received_quantity: string;
  uom: string;
  received_at: string;
  is_closing: boolean;
  closing_reference: string | null;
  physical_delivery_ref?: string | null;
  supersedes_event_ref?: string | null;
  correction_event_at?: string | null;
  inspection?: {
    inspection_ref: string; evidence_ref: string; inspected_at: string;
    inspected_quantity: string; good_quantity: string; damaged_quantity: string;
  };
}

export interface StockRow {
  material_code: string;
  uom: string;
  system_quantity: string;
}

export interface CountRow {
  material_code: string;
  uom: string;
  is_counted: boolean;
  physical_quantity: string | null;
}

export interface NormalizedRowsByKind {
  EXPECTED: ExpectedRow;
  COMMITMENT: CommitmentRow;
  RECEIVING: ReceivingRow;
  STOCK: StockRow;
  COUNT: CountRow;
}

export interface NormalizedValidationRow<K extends ImportKind = ImportKind> {
  rowNumber: number;
  component?: string;
  normalized: NormalizedRowsByKind[K];
}

export interface ValidationScope {
  warehouseId: string;
  mode: ValidationMode;
}

export interface MaterialReference extends ValidationScope {
  code: string;
  uom: string;
}

export interface SupplierReference extends ValidationScope {
  code: string;
}

export interface ExpectedReference extends ValidationScope {
  sourceRef: string;
  committed: boolean;
  materialCode?: string;
  uom?: string;
}

export interface CommitmentReference extends ValidationScope {
  inboundSourceRef: string;
  eventRef: string;
  eventType: 'INITIAL' | 'CHANGE';
  eventAt: string;
  committed: boolean;
}

export interface CutoffReference extends ValidationScope {
  id: string;
  status: 'SIMULATED' | 'VERIFIED' | 'UNVERIFIED';
  businessDate?: string;
}

/** Snapshot UJI only; repository implementation is supplied by the integration layer. */
export interface ReferenceSnapshot {
  version: string;
  materials: readonly MaterialReference[];
  suppliers: readonly SupplierReference[];
  expected: readonly ExpectedReference[];
  commitments: readonly CommitmentReference[];
  cutoffs: readonly CutoffReference[];
  receipts?: readonly (ValidationScope & {
    inboundSourceRef: string; eventRef: string; isClosing: boolean;
    receivedAt?: string; correctionAt?: string | null; supersedesRef?: string | null; uom?: string;
  })[];
  existingSource?: 'DUPLICATE' | 'CONFLICT';
  committedInspectionRefs?: readonly string[];
  inventoryReplacement?: 'ACTIVE' | 'NOT_FOUND' | 'SUPERSEDED';
  matchingInventoryBatchId?: string;
}

export type LookupResult<T> =
  | { status: 'FOUND'; value: T }
  | { status: 'NOT_FOUND' | 'NOT_COMMITTED' | 'WAREHOUSE_MISMATCH' | 'MODE_MISMATCH' | 'AMBIGUOUS' };

export interface ReferenceLookupContext extends ValidationScope {
  batchId: string;
  kind: ImportKind;
}

/** Read boundary for a future adapter. This phase supplies no database implementation. */
export interface ImportValidationRepository {
  readReferenceSnapshot(context: ReferenceLookupContext): Promise<ReferenceSnapshot>;
}

/** Pure resolver boundary over an immutable, versioned snapshot. */
export interface ImportReferenceResolver {
  findMaterial(snapshot: ReferenceSnapshot, code: string, scope: ValidationScope): LookupResult<MaterialReference>;
  findSupplier(snapshot: ReferenceSnapshot, code: string, scope: ValidationScope): LookupResult<SupplierReference>;
  findCommittedExpected(snapshot: ReferenceSnapshot, sourceRef: string, scope: ValidationScope): LookupResult<ExpectedReference>;
  findCommittedCommitments(snapshot: ReferenceSnapshot, inboundSourceRef: string, scope: ValidationScope): LookupResult<readonly CommitmentReference[]>;
  findCutoff(snapshot: ReferenceSnapshot, cutoffId: string, scope: ValidationScope): LookupResult<CutoffReference>;
}

export interface ValidationMetadata extends Record<string, unknown> {
  kind: ImportKind;
  warehouse_id: string;
  mode: ValidationMode;
  contract_version: string;
  cutoff_id?: string | null;
}

export interface ImportValidationInput<K extends ImportKind = ImportKind> {
  batchId: string;
  kind: K;
  warehouseId: string;
  mode: ValidationMode;
  contractVersion: string;
  sourceHash: string;
  metadata: ValidationMetadata;
  rows: readonly NormalizedValidationRow<K>[];
  validationVersion: string;
  /** Internal UC-17 validation for an already verified single EXPECTED release target. */
  expectedReleaseCorrectionRef?: string;
  /** Optional already-loaded immutable snapshot; otherwise repository DI loads it. */
  referenceSnapshot?: ReferenceSnapshot;
}

/** Core fields match the candidate SRS-51 ValidationIssue. Extra fields are Fase A diagnostics only. */
export interface BusinessValidationIssue {
  id: string;
  severity: ValidationSeverity;
  code: string;
  message: string;
  rowNumber?: number;
  field?: string;
  affectedRowNumbers: readonly number[];
  businessKey?: string;
  scopeKey: string;
  reason: string;
  decisionStatus: DecisionStatus;
  component: string;
  diagnosticOrigin?: ValidationDiagnosticOrigin;
}

export interface ValidationBatchContext {
  batchId: string;
  kind: ImportKind;
  warehouseId: string;
  mode: ValidationMode;
  cutoffId: string | null;
  contractVersion: string;
  sourceHash: string;
  referenceSnapshotVersion: string;
}

export interface ImportValidationResult {
  status: 'VALID' | 'INVALID';
  statusContractStatus: 'PROPOSED';
  errorCount: number;
  warningCount: number;
  rowCount: number;
  issues: readonly BusinessValidationIssue[];
  validationVersion: string;
  issueIdentityStatus: 'PROPOSED';
  fingerprint: string;
  fingerprintStatus: 'PROPOSED';
  batchContext: ValidationBatchContext;
  duplicateOfBatchId?: string;
}
