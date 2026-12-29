import type { DelegatedPermission, WarehouseScope } from '@siris/contracts';
import type { PoolClient } from 'pg';
import { AppError, ForbiddenError } from '../errors/app-error.js';
import { delegatedPermissionRole } from './permissions.js';
import { lockCurrentSessionScope, type ScopedSessionIdentity } from './session-scope.js';

export async function checkGrantStore(client: PoolClient): Promise<boolean> {
  const { rows: [store] } = await client.query<{ ready: boolean }>(
    "SELECT to_regclass('account_permission_grants') IS NOT NULL AS ready",
  );
  return store?.ready === true;
}

export async function lockScopedGrants(
  client: PoolClient, session: ScopedSessionIdentity, scope: WarehouseScope, requireStore = true,
): Promise<DelegatedPermission[]> {
  await lockCurrentSessionScope(client, session, scope);
  if (!await checkGrantStore(client)) {
    if (requireStore) throw new AppError(503, 'PERMISSION_STORE_UNAVAILABLE', 'Penyimpanan izin belum siap.');
    return [];
  }
  const { rows } = await client.query<{ permission: DelegatedPermission }>(
    `SELECT permission FROM account_permission_grants WHERE user_id=$1 AND warehouse_id=$2 AND mode=$3
     ORDER BY permission`, [session.accountId, scope.warehouse_id, scope.mode],
  );
  return rows.map(({ permission }) => permission).filter((permission) => delegatedPermissionRole(permission) === session.role);
}

export async function requireScopedGrant(
  client: PoolClient, session: ScopedSessionIdentity, scope: WarehouseScope, permission: DelegatedPermission,
): Promise<DelegatedPermission[]> {
  if (delegatedPermissionRole(permission) !== session.role) throw new ForbiddenError();
  const grants = await lockScopedGrants(client, session, scope);
  if (!grants.includes(permission)) throw new ForbiddenError();
  return grants;
}
