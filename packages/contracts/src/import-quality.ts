import type { ImportKind } from './enums.js';
import type { ActionEligibility, CorrectionState, CorrectionSummaryDto } from './foundation.js';

export interface ImportDataIssueDto {
  id: string;
  validation_issue_id: string | null;
  code: string;
  status: 'INVALID' | 'MISSING' | 'NOT_COUNTED' | 'UNMATCHED' | 'UOM_MISMATCH' | 'WARNING';
  action: 'REVALIDATE_SOURCE' | 'REQUEST_CORRECTION' | 'REVIEW_WARNING' | null;
  source_rows?: readonly { row_id: string; sheet_index: number | null; physical_row: number | null }[];
  fixable: boolean;
  component: string;
  row_numbers: readonly number[];
  field: string | null;
  message: string;
  resolution: string;
}

export interface ImportDataIssuesDto {
  batch_id: string;
  preview_revision_id: string | null;
  kind: ImportKind;
  warehouse_id: string;
  mode: 'UJI';
  source_reference: string;
  owner_id: string;
  items: ImportDataIssueDto[];
  comparison_fingerprint: string | null;
  next_offset: number | null;
}

export interface CreateCorrectionRequest {
  workflow_kind: 'DRAFT' | 'COMMITTED';
  source_batch_id: string;
  replacement_batch_id: string;
  expected_source_preview_fingerprint: string | null;
  replacement_preview_fingerprint?: string;
  source_row_id?: string;
  evidence_reference?: string;
  reason: string;
}

export interface CommittedCorrectionSourceDto {
  warehouse_id: string;
  mode: 'UJI';
  kind: 'EXPECTED' | 'COMMITMENT';
  source_batch_id: string;
  source_row_id: string;
  source_reference: string;
  source_preview_revision_id: string;
  expected_source_preview_fingerprint: string;
  validation_version: string;
  before_values: Record<string, unknown>;
}

export interface CorrectionListItemDto extends CorrectionSummaryDto {
  workflow_kind: CreateCorrectionRequest['workflow_kind'];
  kind: ImportKind;
  requested_by: string;
  source_reference: string;
  created_at: string;
  recompute_status: 'PENDING' | 'READY' | 'FAILED' | null;
  recompute_failure_code: string | null;
  actions: { cancel: ActionEligibility; approve: ActionEligibility; reject: ActionEligibility };
}

export interface CorrectionFilters {
  view: 'owner' | 'review';
  limit: number;
  kind?: ImportKind;
  state?: CorrectionState;
  source_reference?: string;
  requested_by?: string;
  from?: string;
  to?: string;
  before_at?: string;
  before_id?: string;
}

export interface CorrectionDetailDto extends CorrectionListItemDto {
  source_hash: string;
  source_row_id: string | null;
  source_preview_fingerprint: string | null;
  replacement_batch_id: string;
  replacement_row_id: string | null;
  replacement_source_hash: string;
  replacement_source_reference: string;
  replacement_preview_fingerprint: string;
  warning_set_hash: string;
  preview_status: 'VALID' | 'INVALID';
  preview_warning_count: number;
  preview_expires_at: string;
  preview_issues: ImportDataIssueDto[];
  evidence_reference: string | null;
  reviewed_at: string | null;
  cancelled_at: string | null;
  revision: number;
  reviewed_by: string | null;
  review_reason: string | null;
  cancellation_reason: string | null;
  reason: string;
  before_values: Record<string, unknown>;
  after_values: Record<string, unknown>;
}

export interface CorrectionDecisionRequest {
  expected_version: number;
  reason: string;
}

export type ReviewCorrectionRequest = CorrectionDecisionRequest & (
  { decision: 'APPROVED'; preview_fingerprint: string; warning_set_hash: string } | { decision: 'REJECTED' }
);

export interface ApplyCorrectionRequest {
  expected_version: number;
  preview_fingerprint: string;
  acknowledged_warnings?: string[];
  warning_set_hash?: string;
}
