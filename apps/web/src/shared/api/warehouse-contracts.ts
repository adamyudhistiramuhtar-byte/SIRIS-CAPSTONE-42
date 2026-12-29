import type { CaseState, DispositionOption, ImportKind, InboundConditionDto, InboundOrderDto } from '@siris/contracts';

export interface MaterialRow {
  material_id: string; material_code: string; material_name: string;
  stock_status: 'AVAILABLE' | 'AMBIGUOUS_SOURCE'; location: string | null;
  stock_observation: {
    system_quantity: string; available_quantity: string | null; uom: string; cutoff_date: string;
    cutoff_id: string; stock_line_id: string; batch_id: string; source_row_id: string; source_hash: string;
  } | null;
}

export interface MovementRow {
  id: string; movement_ref: string; material_code: string; occurred_at: string; uom: string; quantity: string;
  direction: 'IN' | 'OUT'; source_batch_id: string; source_row_id: string; source_hash: string;
}

export interface ReceiptEvent {
  event_id: string; inbound_id: string; event_type: string; event_ref: string;
  physical_occurrence_at: string | null; received_quantity: string | null; uom: string | null;
  receipt_status: 'ACTIVE' | 'SUPERSEDED' | 'OUTSIDE_LIFECYCLE' | null;
  is_closing: boolean | null; source_row_id: string | null; source_batch_id: string | null; source_actor_id: string | null;
  supersedes_event_ref: string | null;
}

export interface InboundSourceEvent extends ReceiptEvent {
  occurred_at: string;
  source_ref: string;
  po_ref: string | null;
  material_code: string | null;
  material_name: string | null;
  supplier_code: string | null;
  promised_date: string | null;
  requested_date: string;
  release_date: string | null;
}

export interface OrderDetail extends InboundOrderDto {
  warehouse_id: string; mode: 'UJI'; as_of: string; inspection_status: string;
  inspections: InboundConditionDto[];
  corrections: { correction_id: string; version: number; effective_at: string; recompute_status: string }[];
  commitment_changes: { event_ref: string; promised_date: string; previous_promised_date: string | null; event_at: string }[];
}

export type DamageState = 'REPORTED' | 'QUARANTINED' | 'AWAITING_DISPOSITION' | 'AWAITING_EXECUTION' | 'VERIFIED' | 'RETURNED';
export interface DamageRow {
  id: string; warehouse_id: string; inbound_id: string; receipt_id: string; reported_by: string; source_ref: string;
  state: DamageState; version: number; received_quantity: string; damaged_quantity: string; uom: string;
  condition: string; quarantine_reference: string | null; occurred_at: string; updated_at: string;
}
export interface DamageDetail extends DamageRow {
  good_quantity: string; case_id: string; case_state: CaseState;
  available_actions: { revise: boolean; execute: boolean; verify: boolean; decide: boolean; return_close: boolean };
  decisions: { version: number; option: DispositionOption; quantity: string; uom: string; supplier_confirmation_ref: string | null;
    effective_at: string; reason: string; decided_by: string }[];
  returns: { id: string; disposition_version: number; erp_reference: string; state: string; version: number; quantity: string; uom: string }[];
  executions: { id: string; disposition_version: number; performed_by: string; execution_reference: string;
    quantity: string; uom: string; executed_at: string; condition: string }[];
  verifications: { id: string; disposition_version: number; execution_id: string; outcome: 'VERIFIED' | 'RETURNED';
    quantity: string; reason: string; verified_at: string }[];
  revisions: { revision: number; damaged_quantity: string; condition: string; quarantine_reference: string | null;
    occurred_at: string; actor_id: string; reason: string }[];
}

export type EvidenceTarget = { field: 'stock_line_id' | 'count_line_id' | 'receipt_id'; id: string };
export interface TargetEvidence {
  evidence_id: string; file_name: string; media_type: string; size_bytes: number; warehouse_id: string; verified_at?: string | null;
  status: 'PENDING_FINALIZE' | 'READY' | 'FAILED' | 'LEGACY_UNVERIFIED';
  stock_line_id?: string | null; count_line_id?: string | null; receipt_id?: string | null;
}

export interface DiscrepancyRow {
  id: string; state: CaseState; version: number; warehouse_id: string; mode: 'UJI'; run_id: string; line_id: string;
  occurred_at: string; updated_at: string; due_at: string | null; material_id: string; variance: string;
  owner_id?: string; assignee_id?: string | null;
}
export interface CaseActionEntry {
  case_version: number; action: string; actor_id: string; reason?: string; occurred_at: string; evidence_ids?: string[];
}
export interface DiscrepancyDetail extends DiscrepancyRow {
  owner_id: string; assignee_id: string | null; actions: CaseActionEntry[];
}

export interface BatchLineage {
  batch: { batch_id: string; warehouse_id: string; mode: 'UJI'; kind: ImportKind; status: string; source_reference: string;
    source_hash: string | null; preview_fingerprint: string | null; created_by: string | null };
  rows: { row_id: string; row_number: number; component: string | null; normalized: Record<string, unknown> | null;
    domain_records: { id: string; type: string; inbound_id: string | null; is_closing: boolean | null }[] }[];
  next_cursor: string | null;
}

export interface CorrectionReplacementPreview {
  batch_id: string; warehouse_id: string; mode: 'UJI'; kind: ImportKind; status: 'VALID' | 'INVALID';
  fingerprint: string; preview_expires_at: string; warning_count: number; error_count: number;
  normalized_rows: { component: string; row_number: number; normalized: Record<string, unknown> }[];
}

export interface OwnedBatch {
  batch_id: string; kind: ImportKind; warehouse_id: string; mode: 'UJI'; status: string; source_reference: string;
  row_count: number; created_at: string;
}
