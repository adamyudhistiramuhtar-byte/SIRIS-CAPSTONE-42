import type { PoolClient } from 'pg';
import { assertTransactionalWarehouseAccess, requireUjiMode } from '../../auth/data-scope.js';
import { requireImportPermission } from '../../auth/permissions.js';
import { lockCurrentSessionScope } from '../../auth/session-scope.js';
import type { ImportKind, StageActor } from './staging-contract.js';

export async function lockImportAuthorization(
  client: PoolClient, actor: StageActor, batch: { kind: ImportKind; warehouse_id: string; mode: 'UJI' | 'ACTUAL' },
): Promise<void> {
  requireUjiMode(batch.mode);
  if (actor.session_id !== undefined) {
    requireImportPermission(actor.role, batch.kind);
    await lockCurrentSessionScope(client, {
      sessionId: actor.session_id, accountId: actor.actor_id, role: actor.role,
    }, batch);
    return;
  }
  await assertTransactionalWarehouseAccess(client, actor.actor_id, batch.warehouse_id, actor.role);
}
