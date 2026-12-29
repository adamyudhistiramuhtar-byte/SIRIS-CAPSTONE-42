import type { PoolClient } from 'pg';
import { appendAuditEvent, type AuditEventInput, type WorkflowAuditAction } from '../../audit/audit.repository.js';
import { requireUjiMode } from '../../auth/data-scope.js';
import { AppError } from '../../errors/app-error.js';
import { executeIdempotently, type IdempotentRequest } from './idempotency.js';

interface WorkflowRequest extends IdempotentRequest {
  mode: 'UJI';
  operation: WorkflowAuditAction;
  correlationId: string;
}

interface WorkflowChange {
  subjectId: string;
  subjectVersion: number;
  relatedBatchIds?: readonly string[];
  contextSafe?: AuditEventInput['contextSafe'];
}

/** Reauthorize under lock before replay. Persist changes and their event on the same transaction client. */
export async function executeWorkflowMutation<Resource, Result extends object>(
  client: PoolClient,
  request: WorkflowRequest,
  authorize: () => Promise<Resource>,
  matchesLegacy: (result: Result) => boolean,
  mutate: (resource: Resource) => Promise<{ result: Result; change: WorkflowChange | null }>,
) {
  requireUjiMode(request.mode);
  const resource = await authorize();
  return executeIdempotently<Result>(client, request, matchesLegacy, async () => {
    const { result, change } = await mutate(resource);
    if (change) {
      const subject = request.operation.split('.')[0];
      const batchId = subject === 'import' ? change.subjectId : null;
      const auditId = await appendAuditEvent(client, {
        actorId: request.actorId, warehouseId: request.warehouseId, mode: 'UJI', batchId, batchIds: change.relatedBatchIds,
        action: request.operation, outcome: 'SUCCESS', correlationId: request.correlationId,
        contextSafe: {
          ...change.contextSafe,
          ...(subject === 'correction' ? { correction_id: change.subjectId, correction_version: change.subjectVersion } : {}),
          ...(subject === 'account' ? { account_id: change.subjectId, access_version: change.subjectVersion } : {}),
          ...(subject === 'case' ? { case_id: change.subjectId, case_version: change.subjectVersion } : {}),
          ...(subject === 'recommendation' ? { recommendation_id: change.subjectId, recommendation_version: change.subjectVersion } : {}),
          ...(subject === 'kpi' ? { policy_id: change.subjectId, policy_version: change.subjectVersion } : {}),
        },
      });
      if (!auditId) throw new AppError(500, 'TRANSACTION_FAILED', 'Audit workflow gagal disimpan.');
      // The import success audit publishes through the trigger in 028.
      if (subject === 'recommendation') await client.query(
        `INSERT INTO workflow_outbox(warehouse_id,mode,audit_event_id,recommendation_id,subject_version)
         VALUES ($1,'UJI',$2,$3,$4)`, [request.warehouseId,auditId,change.subjectId,change.subjectVersion],
      );
      else if (subject === 'kpi') await client.query(
        `INSERT INTO workflow_outbox(warehouse_id,mode,audit_event_id,kpi_policy_id,subject_version)
         VALUES ($1,'UJI',$2,$3,$4)`, [request.warehouseId,auditId,change.subjectId,change.subjectVersion],
      );
      else if (batchId === null) await client.query(
        `INSERT INTO workflow_outbox
           (warehouse_id, mode, audit_event_id, batch_id, case_id, correction_id, account_id, subject_version)
         VALUES ($1,'UJI',$2,$3,$4,$5,$6,$7)`,
        [request.warehouseId, auditId, batchId, subject === 'case' ? change.subjectId : null,
          subject === 'correction' ? change.subjectId : null, subject === 'account' ? change.subjectId : null,
          change.subjectVersion],
      );
    }
    return result;
  });
}
