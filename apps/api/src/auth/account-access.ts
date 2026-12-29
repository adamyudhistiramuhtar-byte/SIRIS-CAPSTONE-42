import { BUSINESS_USER_ROLES, FOUNDATION_ERROR_CODES, type AccountAccessChange, type AccountPermissionChange, type AccountResetTargetDto,
  type AccountPermissionResult, type AdministrativePermission, type DelegatedPermission, type ManagedAccountDto,
  type UserRole, type WarehouseScope } from '@siris/contracts';
import type { Pool, PoolClient } from 'pg';
import { appendAuditEvent, recordAuditEvent } from '../audit/audit.repository.js';
import { requireExpectedVersion } from '../domain/rules/version.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../errors/app-error.js';
import { isDatabaseConnectionLoss, withTransaction } from '../shared/db/transaction.js';
import { executeWorkflowMutation } from '../shared/db/workflow-mutation.js';
import { requireUjiMode } from './data-scope.js';
import { delegatedPermissionRole, isAdministrativePermission } from './permissions.js';
import { requireScopedGrant } from './scoped-permissions.js';
import type { ScopedSessionIdentity } from './session-scope.js';

export interface ManagementContext {
  session: ScopedSessionIdentity;
  scope: WarehouseScope;
  correlationId: string;
}

export interface ManagementMutationContext extends ManagementContext {
  key: string;
}

export interface ManagedAccountCreation {
  username: string;
  display_name: string;
  role: UserRole;
  warehouse_ids: string[];
  credential_verifier: string;
}

type AccountOperation = 'account.create' | 'account.access.update' | 'account.reset' | 'account.permission.update';
type AccountRow = Omit<ManagedAccountDto, 'warehouse_ids'>;
interface AccountGrant {
  warehouse_id: string;
  permission: DelegatedPermission;
}

const controlPermissions = ['account.manage', 'scope.manage', 'permission.manage'] as const;
const normalizeAssignments = (ids: readonly string[]): string[] => [...new Set(ids)].sort();

async function runAccountMutation<Resource, Result extends object>(
  pool: Pool, context: ManagementMutationContext, operation: AccountOperation, targetId: string | null,
  fields: readonly (string | boolean | readonly string[])[], authorize: (client: PoolClient) => Promise<Resource>,
  mutate: (client: PoolClient, resource: Resource) => Promise<{
    result: Result;
    change: { subjectId: string; subjectVersion: number; contextSafe?: Record<string, string | boolean> } | null;
  }>,
  authorizeReplay?: (client: PoolClient, result: Result) => Promise<void>,
) {
  const { session, scope, key, correlationId } = context;
  requireUjiMode(scope.mode);
  if (session.role !== 'MANAGEMENT' || (targetId !== null && targetId === session.accountId)) throw new ForbiddenError();
  let authorized = false;
  try {
    return await withTransaction(pool, 'READ COMMITTED', async (client) => {
      authorized = false;
      // The controlled bootstrap uses the same lock. Take user locks before assignment/session locks.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('siris-management-administration:UJI'))");
      await client.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [targetId ? [session.accountId, targetId] : [session.accountId]]);
      const outcome = await executeWorkflowMutation<Resource, Result>(client, {
        actorId: session.accountId, warehouseId: scope.warehouse_id, mode: 'UJI', operation, key, correlationId,
        requestFields: fields, retainCompleted: true,
      }, async () => {
        const resource = await authorize(client);
        authorized = true;
        return resource;
      }, () => false, (resource) => mutate(client, resource));
      if (outcome.replayed && authorizeReplay) await authorizeReplay(client, outcome.result);
      return outcome;
    });
  } catch (error) {
    if (isDatabaseConnectionLoss(error)) {
      throw new AppError(503, FOUNDATION_ERROR_CODES.outcomeUnknown, 'Hasil perubahan akses belum diketahui. Ulangi dengan idempotency key yang sama.');
    }
    if (authorized) await recordAuditEvent(pool, {
      actorId: session.accountId, warehouseId: scope.warehouse_id, mode: 'UJI', batchId: null,
      action: operation, outcome: 'FAILURE', correlationId,
      contextSafe: { account_id: targetId, failure_code: error instanceof AppError ? error.code : 'TRANSACTION_FAILED' },
    }).catch(() => undefined);
    throw error;
  }
}

async function lockTargetInScope(
  client: PoolClient, context: ManagementContext, targetId: string, permission: AdministrativePermission, lockAssignments = true,
): Promise<ManagedAccountDto> {
  const { scope, session } = context;
  await requireScopedGrant(client, session, scope, permission);
  const { rows: [account] } = await client.query<AccountRow>(
    `SELECT u.id::text AS account_id,u.username,u.full_name AS display_name,u.role,u.is_active,u.access_version AS version
     FROM users u WHERE u.id=$1 AND u.role=ANY($3::text[]) AND EXISTS (
       SELECT 1 FROM user_warehouses a WHERE a.user_id=u.id AND a.warehouse_id=$2
     )`, [targetId, scope.warehouse_id, BUSINESS_USER_ROLES],
  );
  if (!account) throw new NotFoundError('Akun tidak ditemukan pada scope ini.');
  const { rows } = await client.query<{ warehouse_id: string }>(
    `SELECT warehouse_id::text FROM user_warehouses WHERE user_id=$1 ORDER BY warehouse_id ${lockAssignments ? 'FOR UPDATE' : ''}`,
    [targetId],
  );
  return { ...account, warehouse_ids: normalizeAssignments(rows.map(({ warehouse_id }) => warehouse_id)) };
}

async function targetGrants(client: PoolClient, targetId: string): Promise<AccountGrant[]> {
  // This transaction and bootstrap take the same advisory lock, and the target user is locked.
  const { rows } = await client.query<AccountGrant>(
    `SELECT warehouse_id::text, permission FROM account_permission_grants
     WHERE user_id=$1 AND mode='UJI' ORDER BY warehouse_id, permission`, [targetId],
  );
  return rows;
}

async function requireForWarehouses(
  client: PoolClient, context: ManagementContext, warehouseIds: readonly string[], permission: AdministrativePermission,
  protectedGrants: readonly AccountGrant[] = [],
): Promise<void> {
  for (const warehouseId of warehouseIds) {
    const scoped = await requireScopedGrant(client, context.session, { ...context.scope, warehouse_id: warehouseId }, permission);
    if (protectedGrants.some((grant) => grant.warehouse_id === warehouseId && !scoped.includes(grant.permission))) {
      throw new ForbiddenError('Perubahan memerlukan otoritas atas izin akun target.');
    }
  }
}

function controlledWarehouses(account: ManagedAccountDto, grants: readonly AccountGrant[]): string[] {
  if (account.role !== 'MANAGEMENT' || !account.is_active) return [];
  return account.warehouse_ids.filter((id) => controlPermissions.every((permission) =>
    grants.some((grant) => grant.warehouse_id === id && grant.permission === permission)));
}

async function protectLastAdministrator(client: PoolClient, warehouseIds: readonly string[]): Promise<void> {
  if (warehouseIds.length === 0) return;
  const { rows } = await client.query(
    `SELECT scope.id FROM unnest($1::uuid[]) scope(id) WHERE NOT EXISTS (
       SELECT 1 FROM account_permission_grants g JOIN users u ON u.id=g.user_id
       JOIN warehouses w ON w.id=g.warehouse_id AND w.is_active
       WHERE g.warehouse_id=scope.id AND g.mode='UJI' AND u.role='MANAGEMENT' AND u.is_active
         AND g.permission=ANY($2::text[])
       GROUP BY g.user_id HAVING count(*)=cardinality($2::text[])
     )`, [warehouseIds, controlPermissions],
  );
  if (rows.length > 0) throw new ConflictError('Gudang harus tetap memiliki Management dengan kewenangan administrasi.', 'LAST_AUTHORIZED_ADMIN');
}

async function advanceVersionAndRevoke(client: PoolClient, account: ManagedAccountDto): Promise<number> {
  const { rows: [advanced] } = await client.query<{ version: number }>(
    `UPDATE users SET access_version=access_version+1,
       updated_at=GREATEST(clock_timestamp(), updated_at + interval '1 microsecond')
     WHERE id=$1 AND access_version=$2 RETURNING access_version AS version`, [account.account_id, account.version],
  );
  if (!advanced) throw new ConflictError('Versi akses akun berubah.', FOUNDATION_ERROR_CODES.staleVersion);
  await client.query('UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL', [account.account_id]);
  return advanced.version;
}

async function assignWarehouses(client: PoolClient, userId: string, warehouseIds: readonly string[]): Promise<void> {
  await client.query(
    `INSERT INTO user_warehouses(user_id,warehouse_id) SELECT $1, id FROM unnest($2::uuid[]) AS warehouse(id)
     ON CONFLICT (user_id,warehouse_id) DO NOTHING`, [userId, warehouseIds],
  );
}

export function createManagedAccount(pool: Pool, context: ManagementMutationContext, input: ManagedAccountCreation) {
  const assignments = normalizeAssignments(input.warehouse_ids);
  return runAccountMutation<void, ManagedAccountDto>(pool, context, 'account.create', null,
    [input.username, input.display_name, input.role, assignments, input.credential_verifier], async (client) => {
      if (!assignments.includes(context.scope.warehouse_id)) throw new ForbiddenError();
      await requireForWarehouses(client, context, assignments, 'account.manage');
      await requireForWarehouses(client, context, assignments, 'scope.manage');
    }, async (client) => {
      const { rows: [created] } = await client.query<AccountRow>(
        `INSERT INTO users(username,password_hash,full_name,role,is_active) VALUES($1,$2,$3,$4,TRUE)
         ON CONFLICT(username) DO NOTHING
         RETURNING id::text AS account_id,username,full_name AS display_name,role,is_active,access_version AS version`,
        [input.username, input.credential_verifier, input.display_name, input.role],
      );
      if (!created) throw new ConflictError('Identitas akun tidak dapat digunakan.', 'ACCOUNT_IDENTITY_CONFLICT');
      await assignWarehouses(client, created.account_id, assignments);
      return { result: { ...created, warehouse_ids: assignments }, change: { subjectId: created.account_id, subjectVersion: created.version } };
    }, async (client, result) => {
      const target = await lockTargetInScope(client, context, result.account_id, 'account.manage');
      await requireForWarehouses(client, context, target.warehouse_ids, 'account.manage');
    });
}

export function readManagedPermissionGrants(pool: Pool, context: ManagementContext, targetId: string) {
  return withTransaction(pool, 'READ COMMITTED', async (client) => {
    // Hold the same lookup snapshot as concurrent administration without changing user rows.
    await client.query("SELECT pg_advisory_xact_lock_shared(hashtext('siris-management-administration:UJI'))");
    const account = await lockTargetInScope(client, context, targetId, 'permission.manage', false);
    const { rows } = await client.query<{ permission: DelegatedPermission }>(
      `SELECT permission FROM account_permission_grants WHERE user_id=$1 AND warehouse_id=$2 AND mode='UJI'
       ORDER BY permission`, [targetId, context.scope.warehouse_id],
    );
    return { ...context.scope, account_id: account.account_id, version: account.version, permissions: rows.map((row) => row.permission) };
  });
}

export function replaceOperationalAccountAccess(
  pool: Pool, context: ManagementMutationContext, targetId: string, input: AccountAccessChange,
) {
  const proposed = input.warehouse_ids && normalizeAssignments(input.warehouse_ids);
  return runAccountMutation(pool, context, 'account.access.update', targetId,
    [targetId, String(input.expected_version), input.role, input.is_active, proposed ?? [], input.revoke_sessions === true],
    async (client) => {
      const account = await lockTargetInScope(client, context, targetId, 'account.manage');
      const desired = proposed ?? account.warehouse_ids;
      const allScopes = normalizeAssignments([...account.warehouse_ids, ...desired]);
      const grants = await targetGrants(client, targetId);
      const revokeAll = account.role !== input.role || !input.is_active;
      const affected = grants.filter((grant) => revokeAll || !desired.includes(grant.warehouse_id));
      await requireForWarehouses(client, context, allScopes, 'account.manage');
      if (proposed) await requireForWarehouses(client, context, allScopes, 'scope.manage');
      if (affected.length > 0) await requireForWarehouses(client, context,
        normalizeAssignments(affected.map((grant) => grant.warehouse_id)), 'permission.manage',
        affected.filter((grant) => isAdministrativePermission(grant.permission)));
      return { account, desired, grants, revokeAll, affected };
    }, async (client, { account, desired, grants, revokeAll, affected }) => {
      requireExpectedVersion(input.expected_version, account.version);
      const changedAssignments = account.warehouse_ids.length !== desired.length ||
        account.warehouse_ids.some((id, index) => id !== desired[index]);
      if (!input.revoke_sessions && !changedAssignments && account.role === input.role && account.is_active === input.is_active) {
        return { result: account, change: null };
      }
      if (affected.length > 0) await client.query(
        `DELETE FROM account_permission_grants WHERE user_id=$1 AND mode='UJI'
         AND ($2::boolean OR NOT (warehouse_id=ANY($3::uuid[])))`, [targetId, revokeAll, desired],
      );
      if (changedAssignments) {
        await client.query('DELETE FROM user_warehouses WHERE user_id=$1 AND NOT (warehouse_id=ANY($2::uuid[]))', [targetId, desired]);
        await assignWarehouses(client, targetId, desired);
      }
      await client.query('UPDATE users SET role=$2,is_active=$3 WHERE id=$1', [targetId, input.role, input.is_active]);
      if (affected.length > 0) await protectLastAdministrator(client, controlledWarehouses(account, grants));
      const version = await advanceVersionAndRevoke(client, account);
      return { result: { ...account, role: input.role, is_active: input.is_active, warehouse_ids: desired, version },
        change: { subjectId: targetId, subjectVersion: version } };
    });
}

async function authorizeCredentialReset(
  client: PoolClient, context: ManagementContext, targetId: string, lockAssignments: boolean,
) {
  if (targetId === context.session.accountId) throw new ForbiddenError();
  const account = await lockTargetInScope(client, context, targetId, 'account.reset', lockAssignments);
  const grants = await targetGrants(client, targetId);
  await requireForWarehouses(client, context, account.warehouse_ids, 'account.reset', account.role === 'MANAGEMENT' ? grants : []);
  if (account.role !== 'MANAGEMENT' && grants.length > 0) {
    await requireForWarehouses(client, context, normalizeAssignments(grants.map((grant) => grant.warehouse_id)), 'permission.manage');
  }
  return account;
}

export function readCredentialResetTarget(pool: Pool, context: ManagementContext, targetId: string): Promise<AccountResetTargetDto> {
  return withTransaction(pool, 'READ COMMITTED', async (client) => {
    await client.query("SELECT pg_advisory_xact_lock_shared(hashtext('siris-management-administration:UJI'))");
    const { account_id, version } = await authorizeCredentialReset(client, context, targetId, false);
    await appendAuditEvent(client, {
      actorId: context.session.accountId, warehouseId: context.scope.warehouse_id, mode: 'UJI', batchId: null,
      action: 'account.reset.target.read', outcome: 'SUCCESS', correlationId: context.correlationId,
      contextSafe: { account_id, access_version: version },
    });
    return { account_id, version };
  });
}

export function resetManagedCredential(
  pool: Pool, context: ManagementMutationContext, targetId: string, expectedVersion: number, verifier: string,
) {
  return runAccountMutation(pool, context, 'account.reset', targetId, [targetId, String(expectedVersion), verifier],
    (client) => authorizeCredentialReset(client, context, targetId, true), async (client, account) => {
    requireExpectedVersion(expectedVersion, account.version);
    await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [targetId, verifier]);
    const version = await advanceVersionAndRevoke(client, account);
    return { result: { ...account, version }, change: { subjectId: targetId, subjectVersion: version } };
  });
}

export function changeManagedPermission(pool: Pool, context: ManagementMutationContext, targetId: string, input: AccountPermissionChange) {
  const { scope } = context;
  return runAccountMutation(pool, context, 'account.permission.update', targetId,
    [targetId, String(input.expected_version), input.permission, input.granted], async (client) => {
      const account = await lockTargetInScope(client, context, targetId, 'permission.manage');
      const callerGrants = await requireScopedGrant(client, context.session, scope, 'permission.manage');
      if (isAdministrativePermission(input.permission) && !callerGrants.includes(input.permission)) throw new ForbiddenError();
      if (input.granted && (!account.is_active || account.role !== delegatedPermissionRole(input.permission))) throw new ForbiddenError();
      return { account, grants: await targetGrants(client, targetId) };
    }, async (client, { account, grants }) => {
      requireExpectedVersion(input.expected_version, account.version);
      const result: AccountPermissionResult = { ...scope, account_id: targetId, permission: input.permission,
        granted: input.granted, version: account.version };
      const exists = grants.some((item) => item.warehouse_id === scope.warehouse_id && item.permission === input.permission);
      if (exists === input.granted) return { result, change: null };
      if (input.granted) await client.query(
        `INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission,granted_by) VALUES($1,$2,'UJI',$3,$4)`,
        [targetId, scope.warehouse_id, input.permission, context.session.accountId],
      );
      else {
        await client.query("DELETE FROM account_permission_grants WHERE user_id=$1 AND warehouse_id=$2 AND mode='UJI' AND permission=$3",
          [targetId, scope.warehouse_id, input.permission]);
        await protectLastAdministrator(client, controlledWarehouses(account, grants));
      }
      const version = await advanceVersionAndRevoke(client, account);
      return { result: { ...result, version }, change: { subjectId: targetId, subjectVersion: version,
        contextSafe: { permission: input.permission, granted: input.granted } } };
    });
}
