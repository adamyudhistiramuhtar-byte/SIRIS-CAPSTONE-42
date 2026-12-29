import type {
  AnalyticsPeriodDto, DashboardQueueItemDto, ScopedPage, UserRole, WarehouseScope,
} from '@siris/contracts';

interface RatioDto {
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  insufficient_data: boolean;
  unavailable_reason?: string | null;
  eligible_count?: number;
  population_count?: number;
}

interface DashboardQueueDto {
  open: number;
  overdue: number;
  priority_items: DashboardQueueItemDto[];
}

interface WorkOrderSummaryDto {
  reference_count: number;
  linked_reference_count: number;
  latest_recorded_at: string | null;
  risk: { reason: string; prerequisite: string };
}

interface DashboardBase extends WarehouseScope {
  period: AnalyticsPeriodDto;
  refreshed_at: string;
}

export type DashboardDto = DashboardBase & ({
  role: 'PRODUCTION';
  work_orders: WorkOrderSummaryDto;
} | {
  role: Exclude<UserRole, 'PRODUCTION'>;
  work_orders?: WorkOrderSummaryDto;
  inbound: {
    source_count: number;
    open_backlog_count: number;
    open_overdue_count: number;
    final_exception_count: number;
    time_exception_count: number;
    quantity_exception_count: number;
  };
  charts: { inbound: { unit: 'COUNT'; series: { date: string; open: number; final: number; open_overdue: number }[] } };
  inventory: {
    stock: { snapshot_count: number; material_count: number; movement_count: number };
    metrics: { i_exact: RatioDto; i_cover: RatioDto;
      i_repeat?: { value: number | null; eligible_cutoffs: number };
      i_var?: { by_uom: { uom: string; signed_net: string | null; absolute: string | null }[] } };
    coverage: { selected_count: number; considered_count: number };
  } | null;
  supplier: {
    metrics: { otd_r: RatioDto; otd_c: RatioDto; quantity_mismatch_rate: RatioDto; s_lead: RatioDto; s_change: RatioDto };
    policy: { version: number; target: string } | null;
    scorecard_count: number;
  } | null;
  cases: DashboardQueueDto;
  tasks: DashboardQueueDto | null;
  freshness: { latest_source_commit_at: string | null; pending: number; failed: number; delivery_basis: 'POLLING' };
});

export interface NotificationDto {
  notification_id: string;
  target_type: 'ADMIN_ACCOUNT' | 'RECOMMENDATION' | 'CORRECTION' | 'RECONCILIATION_RUN'
    | 'DAMAGE_REPORT' | 'INBOUND_SUMMARY' | 'DISCREPANCY_CASE' | 'SUPPLIER_CASE'
    | 'WORK_ORDER_REFERENCE' | 'INBOUND_UPDATE' | 'KPI_POLICY';
  target_id: string;
  message_code: string;
  read_status: 'UNREAD' | 'READ';
  created_at: string;
  read_at: string | null;
  event_at: string;
  recompute_status: string | null;
}

export interface InboxDto extends ScopedPage<NotificationDto> {
  delivery_basis: 'POLLING';
  unread_count: number;
  pending_count: number;
  failed_count: number;
  latest_event_at: string | null;
  latest_delivery_at: string | null;
  latest_correction_effective_at: string | null;
  refreshed_at: string;
}

export interface NotificationReadDto { notification_id: string; read_at: string }

export interface AdministrativeAuditDto {
  id: string;
  actor_id: string | null;
  action: string;
  outcome: string;
  created_at: string;
  correlation_id: string;
  context_safe?: { account_id?: string; access_version?: number };
}
