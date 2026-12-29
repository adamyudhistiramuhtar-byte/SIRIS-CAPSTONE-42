import { ADMINISTRATIVE_PERMISSIONS, IMPORT_KINDS, type AccountRole, type DelegatedPermission, type ImportKind,
  type Permission, type PermissionDto, type PermissionsDto, type WarehouseScope } from '@siris/contracts';
import { ForbiddenError } from '../errors/app-error.js';
import { requireUjiMode } from './data-scope.js';
import type { AuthWarehouse } from './auth.types.js';

type Grants = Partial<Record<Permission, PermissionDto['projection']>>;

const ownInbox = {
  'notification.own.read': 'SUMMARY',
  'notification.own.mark_read': 'SUMMARY',
} as const;

const grants: Record<AccountRole, Grants> = {
  WAREHOUSE: {
    'dashboard.operational.read': 'SUMMARY',
    'inbound.receipt.write': 'OPERATIONAL',
    'inbound.read': 'OPERATIONAL',
    'inventory.sources.write': 'OPERATIONAL',
    'inventory.evidence.access': 'OPERATIONAL',
    'reconciliation.write': 'OPERATIONAL',
    'reconciliation.summary.read': 'SUMMARY',
    'case.read': 'SUMMARY',
    'case.investigate': 'OPERATIONAL',
    'damage.report': 'OPERATIONAL',
    'correction.request': 'OPERATIONAL',
    'inventory.metrics.read': 'SUMMARY',
    'audit.operational.read': 'OPERATIONAL',
    ...ownInbox,
  },
  PURCHASING: {
    'dashboard.operational.read': 'SUMMARY',
    'inbound.plan.write': 'OPERATIONAL',
    'inbound.read': 'OPERATIONAL',
    'work_order.read': 'OPERATIONAL',
    'case.read': 'SUMMARY',
    'case.supplier_follow_up': 'OPERATIONAL',
    'supplier.disposition.decide': 'OPERATIONAL',
    'supplier.return.manage': 'OPERATIONAL',
    'recommendation.respond': 'OPERATIONAL',
    'correction.request': 'OPERATIONAL',
    'supplier.metrics.read': 'SUMMARY',
    'audit.operational.read': 'SUMMARY',
    ...ownInbox,
  },
  PRODUCTION: {
    'dashboard.operational.read': 'SUMMARY',
    'work_order.read': 'OPERATIONAL',
    'audit.operational.read': 'SUMMARY',
    ...ownInbox,
  },
  MANAGEMENT: {
    'dashboard.operational.read': 'SUMMARY',
    'reconciliation.summary.read': 'SUMMARY',
    'supplier.metrics.read': 'SUMMARY',
    'inventory.metrics.read': 'SUMMARY',
    'audit.operational.read': 'SUMMARY',
    ...ownInbox,
  },
};

export function delegatedPermissionRole(permission: DelegatedPermission): AccountRole {
  return permission === 'damage.verify' || permission === 'supplier.case.verify_physical' ? 'WAREHOUSE' : 'MANAGEMENT';
}

export function isAdministrativePermission(permission: DelegatedPermission): boolean {
  return (ADMINISTRATIVE_PERMISSIONS as readonly DelegatedPermission[]).includes(permission);
}

const importPermissions: Record<ImportKind, Permission> = {
  EXPECTED: 'inbound.plan.write',
  COMMITMENT: 'inbound.plan.write',
  RECEIVING: 'inbound.receipt.write',
  STOCK: 'inventory.sources.write',
  COUNT: 'inventory.sources.write',
};

export function allowedImportKinds(role: AccountRole): readonly ImportKind[] {
  const roleGrants: Grants = Object.hasOwn(grants, role) ? grants[role] : {};
  return IMPORT_KINDS.filter((kind) => roleGrants[importPermissions[kind]] !== undefined);
}

/** Capability ceiling. Scope, ownership and workflow decisions still apply at the resource. */
export function requirePermission(role: AccountRole, permission: Permission): PermissionDto['projection'] {
  const roleGrants = Object.hasOwn(grants, role) ? grants[role] : undefined;
  const projection = roleGrants && Object.hasOwn(roleGrants, permission) ? roleGrants[permission] : undefined;
  if (!projection) throw new ForbiddenError();
  return projection;
}

export function requireImportPermission(role: AccountRole, kind: ImportKind): void {
  requirePermission(role, importPermissions[kind]);
}

export function scopedPermissions(
  role: AccountRole,
  assignments: readonly AuthWarehouse[],
  scope: WarehouseScope,
  delegated: readonly DelegatedPermission[] = [],
): PermissionsDto {
  requireUjiMode(scope.mode);
  if (!assignments.some((warehouse) => warehouse.id === scope.warehouse_id)) throw new ForbiddenError();
  const roleGrants = Object.hasOwn(grants, role) ? grants[role] : {};
  return {
    ...scope,
    permissions: [
      ...(Object.entries(roleGrants) as [Permission, PermissionDto['projection']][])
        .map(([permission, projection]) => ({ permission, projection })),
      ...delegated.filter((permission) => delegatedPermissionRole(permission) === role).map((permission): PermissionDto => ({
        permission, projection: isAdministrativePermission(permission) ? 'ADMINISTRATIVE' : 'OPERATIONAL',
      })),
    ],
  };
}
