import type { AccountRole, WarehouseScope } from '@siris/contracts';
import type { Pool, PoolClient } from 'pg';
import { ForbiddenError } from '../errors/app-error.js';
import { requireUjiMode } from './data-scope.js';

export interface ScopedSessionIdentity {
  sessionId: string;
  accountId: string;
  role: AccountRole;
}

/** Fixed parameter order for standalone authorization and final scoped queries. */
export const activeScopedSessionSql = `
  SELECT 1 FROM auth_sessions s
  JOIN users u ON u.id = s.user_id AND u.is_active
  JOIN user_warehouses uw ON uw.user_id = u.id
  JOIN warehouses w ON w.id = uw.warehouse_id AND w.is_active
  WHERE s.id = $1 AND s.user_id = $2 AND u.role = $3 AND w.id = $4 AND $5::text = 'UJI'
    AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
`;

export function scopedSessionValues(session: ScopedSessionIdentity, scope: WarehouseScope) {
  requireUjiMode(scope.mode);
  return [session.sessionId, session.accountId, session.role, scope.warehouse_id, scope.mode];
}

/** Check afresh each delivery cycle. Call with a live, server-authenticated session identity. */
export async function assertCurrentSessionScope(
  database: Pool | PoolClient,
  session: ScopedSessionIdentity,
  scope: WarehouseScope,
): Promise<void> {
  const result = await database.query(activeScopedSessionSql, scopedSessionValues(session, scope));
  if (!result.rowCount) throw new ForbiddenError('Sesi atau assignment tidak lagi berlaku.');
}

/** Lock the user before its session or assignments. Multi-account operations lock users in UUID order first. */
export async function lockCurrentSessionScope(
  client: PoolClient,
  session: ScopedSessionIdentity,
  scope: WarehouseScope,
): Promise<void> {
  const parameters = scopedSessionValues(session, scope);
  const user = await client.query(
    'SELECT 1 FROM users WHERE id = $1 AND role = $2 AND is_active FOR SHARE',
    [session.accountId, session.role],
  );
  if (!user.rowCount) throw new ForbiddenError('Sesi atau assignment tidak lagi berlaku.');
  const result = await client.query(
    `${activeScopedSessionSql} FOR SHARE OF s, uw, w`,
    parameters,
  );
  if (!result.rowCount) throw new ForbiddenError('Sesi atau assignment tidak lagi berlaku.');
}
