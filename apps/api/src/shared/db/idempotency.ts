import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ConflictError } from '../../errors/app-error.js';
import type { WorkflowAuditAction } from '../../audit/audit.repository.js';

type Operation = WorkflowAuditAction | 'import.recovery' | 'reconciliation.create' | 'report.create';

export interface IdempotentRequest {
  actorId: string;
  warehouseId: string;
  mode: 'UJI' | 'ACTUAL';
  operation: Operation;
  key: string;
  /** Validated request fields in a fixed order. Normalize sets before passing them. */
  requestFields: readonly (string | boolean | readonly string[])[];
  reclaimExpired?: boolean;
  retainCompleted?: boolean;
}

interface Reservation<Result> {
  status: string;
  response_payload: Result | null;
  warehouse_id?: string | null;
  mode?: string | null;
  request_hash?: string | null;
  expired: boolean;
}

/** Run inside the mutation transaction, after resource authorization. */
export async function executeIdempotently<Result extends object>(
  client: PoolClient,
  input: IdempotentRequest,
  matchesLegacy: (payload: Result) => boolean,
  mutate: () => Promise<Result>,
): Promise<{ result: Result; replayed: boolean }> {
  const key = [input.actorId, input.operation, input.key] as const;
  const hash = createHash('sha256').update(JSON.stringify([
    input.actorId, input.warehouseId, input.mode, input.operation, ...input.requestFields,
  ])).digest('hex');

  // Acquire on the same key as the unique constraint, including legacy keys.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key[1] + ':' + key[0] + ':' + key[2]]);
  const { rows: [existing] } = await client.query<Reservation<Result>>(
    `SELECT status, response_payload, warehouse_id::text, mode, request_hash,
            expires_at <= CURRENT_TIMESTAMP AS expired
     FROM idempotency_records
     WHERE actor_id=$1 AND action_type=$2 AND idempotency_key=$3`,
    [...key],
  );
  if (existing && existing.expired && input.reclaimExpired !== false &&
      !(input.retainCompleted && existing.status === 'COMPLETED')) {
    await client.query(
      'DELETE FROM idempotency_records WHERE actor_id=$1 AND action_type=$2 AND idempotency_key=$3',
      [...key],
    );
  } else if (existing) {
    const payload = existing.response_payload;
    const sameRequest = existing.request_hash == null
      ? payload !== null && matchesLegacy(payload)
      : existing.warehouse_id === input.warehouseId &&
        existing.mode === input.mode && existing.request_hash === hash;
    if (existing.status === 'COMPLETED' && payload && sameRequest) {
      return { result: payload, replayed: true };
    }
    throw new ConflictError('Operasi ditolak; periksa izin atau kesamaan request.', 'IDEMPOTENCY_CONFLICT');
  }

  const result = await mutate();
  await client.query(
    `INSERT INTO idempotency_records
       (actor_id, action_type, idempotency_key, status, expires_at,
        warehouse_id, mode, request_hash, response_payload)
     VALUES ($1, $2, $3, 'COMPLETED', CURRENT_TIMESTAMP + interval '1 day', $4, $5, $6, $7::jsonb)`,
    [...key, input.warehouseId, input.mode, hash, JSON.stringify(result)],
  );
  return { result, replayed: false };
}
