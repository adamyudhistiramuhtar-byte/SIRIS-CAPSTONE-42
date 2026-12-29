import type { AnalyticsPeriodDto, CaseState, SupplierScorecardDto } from '@siris/contracts';
import type { CaseActionEntry } from './warehouse-contracts';

export type SupplierIssue = 'DELIVERY_DELAY' | 'QUANTITY_MISMATCH' | 'DAMAGE';
export type SupplierChannel = 'PHONE' | 'EMAIL' | 'MEETING' | 'OTHER';
export type SupplierAction = 'ASSIGN' | 'CONTACT' | 'REQUEST_RESPONSE' | 'RESUME' | 'START_RESOLUTION' | 'SUBMIT_REVIEW';

export interface SupplierCaseRow {
  id: string;
  state: CaseState;
  version: number;
  warehouse_id: string;
  owner_id: string;
  assignee_id: string | null;
  issue: SupplierIssue;
  inbound_id: string | null;
  damage_report_id: string | null;
  due_at: string | null;
  updated_at: string;
}

export interface SupplierCaseDetail extends SupplierCaseRow {
  actions: (CaseActionEntry & {
    channel: SupplierChannel | null;
    supplier_reference: string | null;
    summary: string | null;
    review_lane: 'PHYSICAL' | 'EVALUATION' | null;
  })[];
  available_actions: { assign: boolean; contact: boolean; follow_up: boolean; review: boolean };
}

export type RecommendationState = 'OPEN' | 'IN_PROGRESS' | 'AWAITING_REVIEW' | 'RESOLVED' | 'RETURNED';

export interface RecommendationRow {
  id: string;
  source_case_id: string | null;
  source_metric_ref: string | null;
  assigned_to: string;
  assigned_by: string;
  instruction: string;
  state: RecommendationState;
  version: number;
  due_at: string | null;
  updated_at: string;
  overdue: boolean;
}

export interface RecommendationDetail extends RecommendationRow {
  actions: { version: number; actor_id: string; action: 'ASSIGN' | 'START' | 'SUBMIT_RESOLUTION' | 'VERIFY' | 'RETURN';
    reviewed_version: number | null; reason: string; occurred_at: string; evidence_ids: string[] }[];
  evidence: { evidence_id: string; linked_by: string }[];
  available_actions: { respond: boolean; review: boolean };
}

export interface SupplierScorecards {
  items: SupplierScorecardDto[];
  policy: { id: string; version: number; effective_from: string; effective_to: string; target: string } | null;
  period: AnalyticsPeriodDto;
  population: { source_count: number; source_coverage: string };
}
