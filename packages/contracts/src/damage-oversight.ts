import type { CaseState, DispositionOption } from './foundation.js';

export interface DamageReportDetails {
  id: string; warehouse_id: string; inbound_id: string; receipt_id: string; reported_by: string;
  state: string; version: number; damaged_quantity: string; received_quantity: string; uom: string;
  condition: string; quarantine_reference: string | null; occurred_at: string; updated_at: string; source_ref: string;
}

export interface DamageEvidenceAssociation {
  evidence_id: string;
  target_type: 'DAMAGE_REPORT' | 'CASE' | 'CASE_ACTION' | 'VERIFICATION' | 'RETURN';
  target_id: string;
  case_version: number | null;
}

export interface ManagementDamageOversightDto {
  mode: 'UJI';
  report: DamageReportDetails;
  case: {
    id: string; version: number; state: CaseState; owner_id: string; assignee_id: string | null;
    due_at: string | null; updated_at: string;
  };
  source: {
    supplier_id: string; supplier_code: string | null; supplier_name: string | null;
    material_id: string; material_code: string | null; material_name: string | null;
    receipt_ref: string; received_at: string; requested_date: string | null;
    order_date: string | null; po_ref: string | null; line_ref: string | null;
  } | null;
  report_revisions: {
    revision: number; damaged_quantity: string; condition: string; quarantine_reference: string | null;
    occurred_at: string; actor_id: string; reason: string;
  }[];
  dispositions: {
    version: number; previous_version: number | null; option: DispositionOption;
    quantity: string; uom: string; decided_by: string; supplier_confirmation_ref: string; reason: string;
    effective_at: string; due_at: string | null;
  }[];
  verifications: {
    id: string; disposition_version: number; return_id: string | null; execution_id: string | null;
    execution_reference: string; verifier_id: string; outcome: 'VERIFIED' | 'RETURNED'; quantity: string; uom: string;
    condition: string | null; reason: string; executed_at: string; verified_at: string;
  }[];
  returns: {
    id: string; disposition_version: number; erp_reference: string; state: string; version: number;
    quantity: string; uom: string; sent_at: string | null; confirmed_at: string | null; closed_at: string | null;
    actions: { return_version: number; state: string; actor_id: string; reason: string; occurred_at: string }[];
  }[];
  case_actions: {
    case_version: number; actor_id: string; action: string; reason: string; occurred_at: string;
    review_lane: 'PHYSICAL' | 'EVALUATION' | null; channel: string | null; supplier_reference: string | null;
    summary: string | null; contact_occurred_at: string | null;
  }[];
  follow_up_tasks: { id: string; version: number; state: string; assigned_to: string; due_at: string | null }[];
  evidence_associations: DamageEvidenceAssociation[];
}
