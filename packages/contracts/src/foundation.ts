import type { PaginatedData } from './api.js';
import type { DataMode, UserRole } from './enums.js';

export interface WarehouseScope {
  warehouse_id: string;
  mode: DataMode;
}

export interface Versioned {
  version: number;
}

export interface ExpectedVersion {
  expected_version: number;
}

/** Preserve all six fractional digits on the wire. */
export type UtcMicrosecondInstant = string;
/** PostgreSQL NUMERIC serialized as text. Null means no value; "0.000000" is an observation. */
export type ExactDecimal = string;

export interface QuantityValue {
  value: ExactDecimal | null;
  uom: string;
}

export interface BusinessDateRange {
  time_zone: 'Asia/Jakarta';
  from: string;
  to_exclusive: string;
}

export interface SourceFreshness {
  source: string;
  availability: 'AVAILABLE' | 'EMPTY' | 'UNAVAILABLE';
  freshness: 'CURRENT' | 'STALE' | 'UNKNOWN';
  effective_at: UtcMicrosecondInstant | null;
  imported_at: UtcMicrosecondInstant | null;
  as_of: UtcMicrosecondInstant;
  reason_code: string | null;
}

export interface ScopedPage<T> extends PaginatedData<T>, WarehouseScope {
  /** Opaque and bound to the current actor, capability, scope and filters. */
  next_cursor: string | null;
}

export const FOUNDATION_ERROR_CODES = {
  staleVersion: 'STALE_VERSION',
  stateConflict: 'STATE_CONFLICT',
  idempotencyConflict: 'IDEMPOTENCY_CONFLICT',
  approvalRequired: 'APPROVAL_REQUIRED',
  sourceUnavailable: 'SOURCE_NOT_AVAILABLE',
  outcomeUnknown: 'OUTCOME_UNKNOWN',
  invalidCursor: 'INVALID_CURSOR',
} as const;

export type AccountRole = UserRole;

export const ADMINISTRATIVE_PERMISSIONS = [
  'account.manage', 'account.reset', 'scope.manage', 'permission.manage', 'audit.admin.read',
] as const;
export type AdministrativePermission = (typeof ADMINISTRATIVE_PERMISSIONS)[number];

export const DELEGATED_WORKFLOW_PERMISSIONS = [
  'revision.approve', 'damage.verify', 'damage.oversight.read', 'supplier.case.verify_physical', 'supplier.case.verify_evaluation',
  'recommendation.assign', 'recommendation.verify', 'kpi.config.propose', 'kpi.config.approve',
] as const;
export const DELEGATED_PERMISSIONS = [...ADMINISTRATIVE_PERMISSIONS, ...DELEGATED_WORKFLOW_PERMISSIONS] as const;
export type DelegatedPermission = (typeof DELEGATED_PERMISSIONS)[number];

export type Permission =
  | 'dashboard.operational.read'
  | 'inbound.plan.write' | 'inbound.receipt.write' | 'inbound.read'
  | 'work_order.read' | 'inventory.sources.write' | 'inventory.evidence.access'
  | 'reconciliation.write' | 'reconciliation.summary.read'
  | 'case.read' | 'case.investigate' | 'case.supplier_follow_up'
  | 'correction.request' | 'supplier.metrics.read' | 'inventory.metrics.read'
  | 'notification.own.read' | 'notification.own.mark_read'
  | 'audit.operational.read'
  | 'damage.report' | 'supplier.disposition.decide' | 'supplier.return.manage' | 'recommendation.respond'
  | DelegatedPermission;

export interface PermissionDto {
  permission: Permission;
  projection: 'OPERATIONAL' | 'SUMMARY' | 'ADMINISTRATIVE';
}

export interface PermissionsDto extends WarehouseScope {
  permissions: PermissionDto[];
}

export interface ActionEligibility<Action extends string = string> {
  action: Action;
  allowed: boolean;
  reason_code: string | null;
}

export interface ScopedWorkflowDecision extends ExpectedVersion {
  decision: 'APPROVED' | 'REJECTED';
  reason: string;
}

export interface MetricObservation {
  value: ExactDecimal | null;
  numerator: ExactDecimal | null;
  denominator: ExactDecimal | null;
  uom: string | null;
  reason_code: string | null;
}

export const CASE_STATES = [
  'OPEN', 'INVESTIGATING', 'WAITING_RESPONSE', 'IN_RESOLUTION',
  'READY_FOR_REVIEW', 'RESOLVED', 'CANCELLED',
] as const;
export type CaseState = (typeof CASE_STATES)[number];

export const CASE_ACTIONS = [
  'ASSIGN', 'REQUEST_RESPONSE', 'RESUME', 'START_RESOLUTION',
  'SUBMIT_REVIEW', 'RETURN_TO_INVESTIGATION', 'RESOLVE', 'REOPEN', 'CANCEL',
  'RECORD_SUPPLIER_FOLLOW_UP',
] as const;
export type CaseAction = (typeof CASE_ACTIONS)[number];

export type CaseIssue =
  | 'DELIVERY_DELAY' | 'QUANTITY_MISMATCH' | 'STOCK_DISCREPANCY' | 'DATA_ISSUE' | 'DAMAGE';

export const DISPOSITION_OPTIONS = ['RETURN', 'SEPARATE_STORAGE', 'REPLACEMENT', 'ADDITION'] as const;
export type DispositionOption = (typeof DISPOSITION_OPTIONS)[number];

export type VerificationOutcome = 'VERIFIED' | 'RETURNED';

export interface PhysicalVerificationRequest extends ExpectedVersion {
  decision_version: number;
  decision: VerificationOutcome;
  quantity: ExactDecimal;
  uom: string;
  reason: string;
  evidence_ids: readonly string[];
}

export interface CaseSummaryDto extends WarehouseScope, Versioned {
  id: string;
  issue: CaseIssue;
  state: CaseState;
  due_at: UtcMicrosecondInstant | null;
  updated_at: UtcMicrosecondInstant;
}

export interface CaseActionRequest extends ExpectedVersion {
  action: CaseAction;
  reason: string;
}

export type CorrectionState = 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'APPLIED' | 'CANCELLED';

export interface CorrectionSummaryDto extends WarehouseScope, Versioned {
  id: string;
  source_batch_id: string;
  state: CorrectionState;
  effective_at: UtcMicrosecondInstant | null;
}

export interface AccountAccessDto extends Versioned {
  account_id: string;
  role: UserRole;
  is_active: boolean;
  warehouse_ids: string[];
}

export interface AccountAccessChange extends ExpectedVersion {
  role: UserRole;
  is_active: boolean;
  warehouse_ids?: string[];
  revoke_sessions?: boolean;
}

export interface ManagedAccountDto extends AccountAccessDto {
  username: string;
  display_name: string;
}

export interface AccountResetTargetDto {
  account_id: string;
  version: number;
}

export interface AccountPermissionChange extends ExpectedVersion {
  permission: DelegatedPermission;
  granted: boolean;
}

export interface AccountPermissionResult extends WarehouseScope, Versioned {
  account_id: string;
  permission: DelegatedPermission;
  granted: boolean;
}
