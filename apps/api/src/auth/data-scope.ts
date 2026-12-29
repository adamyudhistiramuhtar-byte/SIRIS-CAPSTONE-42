import type { Request } from 'express';
import type { UserRole } from '@siris/contracts';
import type { PoolClient } from 'pg';
import { AppError, ForbiddenError } from '../errors/app-error.js';
import { isUseCaseRoleAllowed } from './auth.middleware.js';
import type { AuthActor } from './auth.types.js';

export function requireUseCaseActor(req: Request, useCase: string): AuthActor {
  const actor = req.authContext?.actor;
  if (!actor || !isUseCaseRoleAllowed(useCase, actor.role)) throw new ForbiddenError();
  return actor;
}

export function requireWarehouseScope(actor: AuthActor, warehouseId: string): void {
  if (!actor.warehouses.some((warehouse) => warehouse.id === warehouseId)) {
    throw new ForbiddenError('Gudang berada di luar assignment sesi.');
  }
}

export function requireUjiMode(mode: 'ACTUAL' | 'UJI'): asserts mode is 'UJI' {
  if (mode !== 'UJI') throw new AppError(422, 'MODE_NOT_ENABLED', 'Mode ACTUAL tidak diizinkan.');
}

/** Recheck trusted session claims before a mutation and hold the assignment through commit. */
export async function assertTransactionalWarehouseAccess(
  client: PoolClient, actorId: string, warehouseId: string, role?: UserRole,
): Promise<void> {
  const result = await client.query(
    `SELECT 1
     FROM users u
     JOIN user_warehouses uw ON uw.user_id = u.id
     JOIN warehouses w ON w.id = uw.warehouse_id
     WHERE u.id = $1 AND u.is_active = TRUE
       AND uw.warehouse_id = $2 AND w.is_active = TRUE
       AND ($3::text IS NULL OR u.role::text = $3)
     FOR SHARE OF u, uw, w`,
    [actorId, warehouseId, role ?? null],
  );
  if (!result.rowCount) throw new ForbiddenError('Otorisasi akun atau gudang tidak lagi berlaku.');
}
