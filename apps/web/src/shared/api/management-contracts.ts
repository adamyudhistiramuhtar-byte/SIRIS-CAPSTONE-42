import type { AnalyticsPeriodDto, KpiPolicyGovernanceDto, ManagementReportSnapshotDto, SupplierScorecardDto } from '@siris/contracts';

export interface KpiPolicy extends KpiPolicyGovernanceDto {
  target: string | null;
  valid_from: string;
  valid_to: string | null;
}
export interface KpiPolicyDetail extends KpiPolicy {
  components: { metric_code: string; weight: string; target: string | null; rule_version: string }[];
  categories: { category_code: string; minimum: string; maximum: string }[];
}
export interface OperationalCase {
  id: string;
  issue: 'DAMAGE' | 'DELIVERY_DELAY' | 'QUANTITY_MISMATCH';
  state: string;
  version: number;
  due_at: string | null;
  updated_at: string;
  owner_id?: string;
  assignee_id?: string | null;
  inbound_id?: string | null;
  damage_report_id?: string | null;
  available_actions?: { review: boolean };
  actions?: { case_version: number; action: string; actor_id: string; reason: string; occurred_at: string;
    review_lane?: 'PHYSICAL' | 'EVALUATION'; channel?: string; supplier_reference?: string; summary?: string; evidence_ids?: string[] }[];
}
export interface DamageSummary {
  id: string; state: string; version: number; updated_at: string;
}
export interface ReportFilters {
  kind: 'SUPPLIER' | 'INVENTORY';
  from?: string;
  to?: string;
  as_of?: string;
  supplier_code?: string;
  item_code?: string;
  po_ref?: string;
  status?: string;
  cutoff_id?: string;
}
export interface ReportMetric {
  metric?: string;
  metric_code?: string;
  value: number | null;
  unit: string;
  numerator?: number | null;
  denominator?: number | null;
  numerator_exact?: string;
  denominator_exact?: string;
  unavailable_reason?: string | null;
  excluded_count?: number | null;
}
export interface InventorySummary {
  i_exact: ReportMetric;
  i_cover: ReportMetric;
  i_repeat: { value: number | null; eligible_cutoffs: number };
  i_var: { by_uom: { uom: string; signed_net: string | null; absolute: string | null }[] };
}
export interface InboundEvaluationFact {
  inbound_id: string;
  source_ref: string;
  supplier_code: string | null;
  lifecycle: string;
  requested_date: string;
  original_commitment: { promised_date: string; event_ref: string } | null;
  effective_commitment: { promised_date: string; event_ref: string } | null;
  closing_date: string | null;
  physical_delivery_status: string;
  quantity_status: string;
  active_receipt_count: number;
  active_receipt_refs: string[];
}
type ReportBase = { warehouse_id: string; mode: 'UJI'; period: AnalyticsPeriodDto };
export type ManagementReport = ReportBase & (
  { kind: 'SUPPLIER'; metrics: Record<string, ReportMetric>; scorecards: SupplierScorecardDto[];
    population: { source_count: number; source_coverage: string }; policy: { version: number } | null;
    inbound_facts: InboundEvaluationFact[];
    fill: (ReportMetric & { group: { supplier_code: string; material_code: string; uom: string } })[] }
  | { kind: 'INVENTORY'; summary: InventorySummary }
);
export interface SavedManagementReport extends ManagementReportSnapshotDto {
  filters: ReportFilters;
  data: ManagementReport;
  findings: { id: string; supplier_code: string; policy_version: number }[];
}
