export interface AnalyticsPeriodDto { from?: string; to?: string; asOf: string }

export interface DashboardQueueItemDto {
  id: string;
  target_type: 'DAMAGE_REPORT' | 'DISCREPANCY_CASE' | 'SUPPLIER_CASE' | 'RECOMMENDATION';
  state: string;
  due_at: string | null;
  overdue: boolean;
  href: string;
}

export interface SupplierScorecardDto {
  supplier_code: string;
  score: string | null;
  target: string | null;
  below_target: boolean | null;
  category: string | null;
  rank: number | null;
  rank_basis: string | null;
  policy_version: number | null;
  unavailable_reason: string | null;
  components: Array<{
    metric_code: string;
    weight: string;
    normalized: string | null;
    contribution: string | null;
    value: number | null;
    unit: string | null;
    numerator: number | null;
    denominator: number | null;
    excluded_count: number | null;
    reason: string | null;
  }>;
}

export interface ManagementReportSnapshotDto {
  id: string;
  report_kind: 'SUPPLIER' | 'INVENTORY';
  fingerprint: string;
  created_at: string;
}
export interface KpiPolicyGovernanceDto {
  id: string;
  warehouse_id: string;
  version: number;
  maker_id: string;
  proposed_at: string;
  proposal_reason: string | null;
  checker_id: string | null;
  decided_at: string | null;
  decision: 'APPROVED' | 'REJECTED' | null;
  decision_reason: string | null;
}

