import type {
  ApplyCorrectionRequest, CommittedCorrectionSourceDto, CorrectionDetailDto, CorrectionFilters, CorrectionListItemDto, CorrectionSummaryDto,
  CreateCorrectionRequest, ReviewCorrectionRequest, CorrectionDecisionRequest,
} from '@siris/contracts';
import type { Pool, PoolClient } from 'pg';
import { requirePermission } from '../../auth/permissions.js';
import { lockCurrentSessionScope } from '../../auth/session-scope.js';
import { appendAuditEvent, type WorkflowAuditAction } from '../../audit/audit.repository.js';
import { requireCorrectionOwner } from '../../domain/rules/correction.js';
import { requireExpectedVersion } from '../../domain/rules/version.js';
import { lockWorkflowPermission, requireDistinctDecisionActor } from '../../domain/rules/workflow-access.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { isDatabaseConnectionLoss, withTransaction } from '../../shared/db/transaction.js';
import { executeWorkflowMutation } from '../../shared/db/workflow-mutation.js';
import { stableJson } from '../import-validation/fingerprint.js';
import { readInventoryBasis } from '../inventory/inventory-basis.js';
import { isPreviewableDbStatus } from '../imports/batch-status.js';
import { DOMAIN_COMMIT_WRITERS, finalizeImportBatch, type DomainCommitWriter } from '../imports/domain-commit.js';
import { assertFreshPreview, assertPreviewUnexpired, readPreviewRevision, stalePreview, type PostgresImportPreviewService } from '../imports/import-preview.service.js';
import { projectImportIssue } from '../imports/import-issue-projection.js';
import { PostgresImportStagingRepository, type PersistedBatch } from '../imports/import-staging.repository.js';
import { validateStagedImport } from '../imports/import-validation-context.js';
import type { StageActor } from '../imports/staging-contract.js';
import { cancelImportDraft, lockCorrectionBatches, readCorrection, readCorrections } from './corrections.repository.js';
import { assertCurrentInboundTarget, businessValues, committedSupersession, normalizedSnapshot, requireState } from './correction-eligibility.js';

type StoredCorrection = Awaited<ReturnType<typeof readCorrection>>;

interface ActorContext {
  actor: StageActor & { session_id: string };
  warehouseId: string;
  correlationId: string;
}

interface MutationContext extends ActorContext {
  key: string;
}

function correctionSummary(item: StoredCorrection): CorrectionSummaryDto {
  const { id, warehouse_id, mode, state, version, source_batch_id, effective_at } = item;
  return { id, warehouse_id, mode, state, version, source_batch_id, effective_at };
}

async function lockActor(client: PoolClient, { actor, warehouseId }: ActorContext) {
  requirePermission(actor.role, 'correction.request');
  if (!actor.warehouse_ids.includes(warehouseId)) throw new ForbiddenError();
  await lockCurrentSessionScope(client, {
    sessionId: actor.session_id, accountId: actor.actor_id, role: actor.role,
  }, { warehouse_id: warehouseId, mode: 'UJI' });
}

function workflowRequest(context: MutationContext, operation: WorkflowAuditAction, requestFields: readonly (string | boolean | readonly string[])[]) {
  return {
    actorId: context.actor.actor_id, warehouseId: context.warehouseId, mode: 'UJI' as const,
    correlationId: context.correlationId, key: context.key, operation, requestFields, retainCompleted: true,
  };
}

function changeFor(item: StoredCorrection) {
  return { subjectId: item.id, subjectVersion: item.version, relatedBatchIds: [item.source_batch_id, item.replacement_batch_id],
    contextSafe: { kind: item.kind, outcome: item.state } };
}

function assertVersion(item: StoredCorrection, version: number) {
  if (item.version !== version) throw new ConflictError('Versi koreksi berubah. Muat ulang detail.', 'STALE_VERSION');
}

function assertBatchScope(context: ActorContext, source: PersistedBatch, replacement: PersistedBatch) {
  requireCorrectionOwner(context.actor.role, source.kind, context.actor.actor_id, source.actor_id);
  requireCorrectionOwner(context.actor.role, replacement.kind, context.actor.actor_id, replacement.actor_id);
  if (source.warehouse_id !== context.warehouseId || replacement.warehouse_id !== context.warehouseId) throw new ForbiddenError();
  requireState(source.kind === replacement.kind && source.cutoff_id === replacement.cutoff_id, 'Jenis atau cutoff batch koreksi berbeda.');
}

function actionEligibility(item: StoredCorrection, view: CorrectionFilters['view']): CorrectionListItemDto['actions'] {
  const pending = item.state === 'REQUESTED';
  const workflowReason = pending ? null : 'STATE_CONFLICT';
  const reviewReason = view === 'review' ? workflowReason : 'ACCESS_DENIED';
  const approvalReason = reviewReason ?? (!item.evidence_reference ? 'SOURCE_REQUIRED' : !item.preview_current ? 'PREVIEW_STALE' : null);
  return {
    cancel: { action: 'cancel', allowed: view === 'owner' && pending,
      reason_code: view === 'owner' ? workflowReason : 'ACCESS_DENIED' },
    approve: { action: 'approve', allowed: approvalReason === null, reason_code: approvalReason },
    reject: { action: 'reject', allowed: reviewReason === null, reason_code: reviewReason },
  };
}

async function lockReviewer(client: PoolClient, { actor, warehouseId }: ActorContext) {
  await lockWorkflowPermission(client, { sessionId: actor.session_id, accountId: actor.actor_id, role: actor.role },
    { warehouse_id: warehouseId, mode: 'UJI' }, 'correction.review');
}

async function cancelReplacement(client: PoolClient, context: ActorContext, item: StoredCorrection, replacement: PersistedBatch) {
  if (replacement.status === 'CANCELLED') return;
  requireState(await cancelImportDraft(client, replacement.batch_id, item.requested_by), 'Batch pengganti tidak dapat dibatalkan.');
  await appendAuditEvent(client, {
    actorId: context.actor.actor_id, warehouseId: item.warehouse_id, mode: 'UJI', batchId: replacement.batch_id,
    action: 'import.cancel', outcome: 'CANCELLED', correlationId: context.correlationId, contextSafe: { kind: item.kind },
  });
}

async function runMutation<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  try {
    return await withTransaction(pool, 'READ COMMITTED', work);
  } catch (error) {
    if (isDatabaseConnectionLoss(error)) {
      throw new AppError(503, 'OUTCOME_UNKNOWN', 'Hasil koreksi belum diketahui. Gunakan Idempotency-Key yang sama.');
    }
    if (['uq_correction_open_source', 'uq_correction_active_successor', 'correction_replacement_batches_pkey'].includes(
      (error as { constraint?: string } | null)?.constraint ?? '',
    )) throw new ConflictError('Sumber atau pengganti sudah terikat ke koreksi lain.', 'STATE_CONFLICT');
    throw error;
  }
}

export class CorrectionsService {
  constructor(private readonly pool: Pool, private readonly previews: PostgresImportPreviewService) {}

  list(context: ActorContext, filters: CorrectionFilters) {
    return withTransaction(this.pool, 'READ COMMITTED', async (client) => {
      const { view, limit } = filters;
      await (view === 'review' ? lockReviewer(client, context) : lockActor(client, context));
      const rows = await readCorrections(client, context.actor, context.warehouseId, null, { ...filters, limit: limit + 1 });
      const items: CorrectionListItemDto[] = rows.slice(0, limit).map((item) => ({
        ...correctionSummary(item), kind: item.kind, workflow_kind: item.workflow_kind, requested_by: item.requested_by,
        source_reference: item.source_reference, created_at: item.created_at, recompute_status: item.recompute_status,
        recompute_failure_code: item.recompute_failure_code, actions: actionEligibility(item, view),
      }));
      const last = items.at(-1);
      return { items, next_cursor: rows.length > limit && last ? { before_at: last.created_at, before_id: last.id } : null };
    });
  }

  detail(context: ActorContext, id: string, view: CorrectionFilters['view']): Promise<CorrectionDetailDto> {
    return withTransaction(this.pool, 'READ COMMITTED', async (client) => {
      await (view === 'review' ? lockReviewer(client, context) : lockActor(client, context));
      const item = await readCorrection(client, context.actor, context.warehouseId, id, view);
      const { preview_current: _current, diagnostics, ...detail } = item;
      return { ...detail, actions: actionEligibility(item, view), preview_issues: diagnostics.map((issue) => projectImportIssue(issue, true)) };
    });
  }

  committedSource(context: ActorContext, batchId: string, rowId: string): Promise<CommittedCorrectionSourceDto> {
    return withTransaction(this.pool, 'REPEATABLE READ', async (client) => {
      if (context.actor.role !== 'PURCHASING') throw new ForbiddenError();
      await lockActor(client, context);
      const source = await PostgresImportStagingRepository.findOwnedBatch(client, batchId, context.actor);
      if (!source || source.warehouse_id !== context.warehouseId || source.status !== 'COMMITTED' ||
        (source.kind !== 'EXPECTED' && source.kind !== 'COMMITMENT')) throw new NotFoundError('Sumber koreksi UJI tidak ditemukan.');
      requireCorrectionOwner(context.actor.role, source.kind, context.actor.actor_id, source.actor_id);
      const [row] = await PostgresImportStagingRepository.readRows(client, batchId, rowId);
      if (!row) throw new NotFoundError('Baris sumber koreksi UJI tidak ditemukan.');
      requireState(source.preview_fingerprint && source.validation_version, 'Versi validasi sumber committed belum tersedia.');
      const revision = await readPreviewRevision(client, source);
      const snapshot = normalizedSnapshot(source, [row]);
      requireState(snapshot.rows[0]?.values, 'Nilai sumber committed tidak tersedia.');
      await assertCurrentInboundTarget(client, source, rowId, row);
      return {
        warehouse_id: source.warehouse_id, mode: 'UJI', kind: source.kind, source_batch_id: source.batch_id, source_row_id: row.id,
        source_reference: source.source_reference, source_preview_revision_id: revision.id,
        expected_source_preview_fingerprint: revision.fingerprint, validation_version: source.validation_version, before_values: snapshot,
      };
    });
  }

  create(context: MutationContext, input: CreateCorrectionRequest) {
    const { actor, warehouseId, correlationId } = context;
    return runMutation(this.pool, async (client) => {
      const operation = input.workflow_kind === 'DRAFT' ? 'correction.revise' : 'correction.request';
      const request = workflowRequest(context, operation, [input.source_batch_id, input.replacement_batch_id,
        input.expected_source_preview_fingerprint ?? '', input.replacement_preview_fingerprint ?? '', input.source_row_id ?? '', input.evidence_reference ?? '', input.reason]);
      return executeWorkflowMutation(client, request, async () => {
        requireState(input.source_batch_id !== input.replacement_batch_id, 'Pilih batch pengganti yang berbeda.');
        const pair = await lockCorrectionBatches(client, actor, input.source_batch_id, input.replacement_batch_id);
        assertBatchScope(context, pair.source, pair.replacement);
        await lockActor(client, context);
        return pair;
      }, () => false, async ({ source, replacement }) => {
        if (source.preview_fingerprint !== input.expected_source_preview_fingerprint) throw stalePreview();
        const draft = input.workflow_kind === 'DRAFT';
        requireState(draft ? isPreviewableDbStatus(source.status) : source.status === 'COMMITTED',
          'State sumber koreksi tidak sesuai workflow.');
        requireState(isPreviewableDbStatus(replacement.status) && source.source_hash !== replacement.source_hash,
          'Batch pengganti harus berupa unggahan baru yang belum committed.');
        const reserved = await client.query(
          `SELECT 1 FROM correction_replacement_batches WHERE batch_id=$1
           UNION ALL SELECT 1 FROM correction_requests WHERE source_batch_id=$2 AND source_row_id IS NOT DISTINCT FROM $3::uuid
             AND state IN ('REQUESTED','APPROVED','APPLIED')`,
          [replacement.batch_id, source.batch_id, input.source_row_id ?? null],
        );
        requireState(!reserved.rowCount, 'Sumber atau pengganti sudah terikat ke koreksi lain.');
        const before = await PostgresImportStagingRepository.readRows(client, source.batch_id);
        const after = await PostgresImportStagingRepository.readRows(client, replacement.batch_id);
        requireState(source.source_hash && source.contract_version && source.source_adapter_version &&
          before.length === source.row_count && before.every((row) => row.normalized && row.raw),
          'Lineage batch sumber tidak lengkap.');
        requireState(replacement.source_hash && replacement.contract_version && replacement.source_adapter_version &&
          after.length === replacement.row_count && after.every((row) => row.normalized && row.raw),
          'Lineage batch pengganti tidak lengkap.');
        if (source.kind !== 'RECEIVING' || draft) {
          const sameRows = stableJson(businessValues(before)) === stableJson(businessValues(after));
          const sameBasis = stableJson(readInventoryBasis(source.metadata, source.kind)) ===
            stableJson(readInventoryBasis(replacement.metadata, replacement.kind));
          requireState(!sameRows || !sameBasis, 'Isi normalized dan basis sumber tidak berubah.');
        }

        let fingerprint: string;
        let replacementRowId: string | null = null;
        if (draft) {
          // Replacement was uploaded by the normal source adapter. Create a fresh preview before retiring the draft.
          const preview = await this.previews.persistRevision(client, actor, replacement, correlationId, true);
          fingerprint = preview.fingerprint;
          requireState(await cancelImportDraft(client, source.batch_id, actor.actor_id), 'Draft sumber berubah.');
          await appendAuditEvent(client, {
            actorId: actor.actor_id, warehouseId, mode: 'UJI', batchId: source.batch_id,
            action: 'import.cancel', outcome: 'CANCELLED', correlationId, contextSafe: { kind: source.kind },
          });
        } else {
          requireState(input.evidence_reference && input.evidence_reference === replacement.source_reference,
            'Referensi bukti harus cocok dengan identitas sumber unggahan pengganti.');
          const effect = committedSupersession(source, replacement, before, after, input.source_row_id);
          replacementRowId = effect.replacementRow?.id ?? null;
          if (effect.expectedReleaseRef) {
            if (input.replacement_preview_fingerprint && replacement.preview_fingerprint !== input.replacement_preview_fingerprint) throw stalePreview();
            const preview = await this.previews.persistRevision(client, actor, replacement, correlationId, true, effect.expectedReleaseRef);
            requireState(preview.status === 'VALID', 'Perbaiki preview tanggal release sebelum meminta review.');
            fingerprint = preview.fingerprint;
          } else {
            if (!input.replacement_preview_fingerprint || replacement.preview_fingerprint !== input.replacement_preview_fingerprint) throw stalePreview();
            const revision = await readPreviewRevision(client, replacement);
            await assertPreviewUnexpired(client, revision.expires_at);
            const validation = await validateStagedImport(client, replacement, true);
            assertFreshPreview(revision, validation);
            requireState(validation.result.status === 'VALID', 'Perbaiki preview pengganti sebelum meminta review.');
            fingerprint = revision.fingerprint;
          }
          await assertCurrentInboundTarget(client, source, input.source_row_id ?? null, effect.replacementRow);
        }

        const { rows: [created] } = await client.query<{ id: string }>(
          `INSERT INTO correction_requests(warehouse_id,mode,source_batch_id,source_row_id,requested_by,workflow_kind)
           VALUES ($1,'UJI',$2,$3,$4,$5) RETURNING id::text`,
          [warehouseId, source.batch_id, input.source_row_id ?? null, actor.actor_id, input.workflow_kind],
        );
        await client.query(
          "INSERT INTO correction_replacement_batches(batch_id,request_id,warehouse_id,mode) VALUES ($1,$2,$3,'UJI')",
          [replacement.batch_id, created.id, warehouseId],
        );
        await client.query(
          `INSERT INTO correction_revisions(request_id,revision,replacement_batch_id,replacement_row_id,preview_fingerprint,
             created_by,reason,before_values,after_values,evidence_reference,source_preview_fingerprint)
           VALUES ($1,1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10)`,
          [created.id, replacement.batch_id, replacementRowId, fingerprint, actor.actor_id, input.reason,
            JSON.stringify(normalizedSnapshot(source, input.source_row_id ? before.filter((row) => row.id === input.source_row_id) : before)),
            JSON.stringify(normalizedSnapshot(replacement, after)), input.evidence_reference ?? null, source.preview_fingerprint],
        );
        if (draft) await this.markApplied(client, created.id, replacement.batch_id, actor.actor_id, 1, 'REQUESTED');
        const item = await readCorrection(client, actor, warehouseId, created.id, 'owner');
        return { result: correctionSummary(item), change: changeFor(item) };
      });
    });
  }

  cancel(context: MutationContext, id: string, input: CorrectionDecisionRequest) {
    return this.transition(context, id, 'correction.cancel', [String(input.expected_version), input.reason], async (client, item) => {
      if (item.state === 'CANCELLED') {
        if (item.cancellation_reason === input.reason &&
            [item.version, item.version - 1].includes(input.expected_version)) return false;
        assertVersion(item, input.expected_version);
      }
      assertVersion(item, input.expected_version);
      requireState(item.state === 'REQUESTED', 'Hanya permintaan terbuka yang dapat dibatalkan.');
      const { replacement } = await lockCorrectionBatches(client, context.actor, item.source_batch_id, item.replacement_batch_id);
      const updated = await client.query(
        `UPDATE correction_requests SET state='CANCELLED', version=version+1, updated_at=CURRENT_TIMESTAMP,
          cancelled_by=$2, cancelled_at=CURRENT_TIMESTAMP, cancellation_reason=$3
         WHERE id=$1 AND state='REQUESTED' AND version=$4`, [id, context.actor.actor_id, input.reason, item.version],
      );
      requireState(updated.rowCount === 1, 'State koreksi berubah.');
      await cancelReplacement(client, context, item, replacement);
      return true;
    });
  }

  review(context: MutationContext, id: string, input: ReviewCorrectionRequest) {
    const { actor, warehouseId } = context;
    const request = workflowRequest(context, 'correction.review', [id, String(input.expected_version), input.decision, input.reason,
      ...(input.decision === 'APPROVED' ? [input.preview_fingerprint, input.warning_set_hash] : [])]);
    return runMutation(this.pool, (client) => executeWorkflowMutation(client, request, async () => {
      await lockReviewer(client, context);
      const item = await readCorrection(client, actor, warehouseId, id, 'review', true);
      requireDistinctDecisionActor(actor.actor_id, item.requested_by);
      return item;
    }, () => false, async (item) => {
      requireExpectedVersion(input.expected_version, item.version);
      requireState(item.state === 'REQUESTED', 'Koreksi tidak menunggu review.');
      const sourceActor: StageActor = { actor_id: item.requested_by, warehouse_ids: [warehouseId],
        role: item.kind === 'EXPECTED' || item.kind === 'COMMITMENT' ? 'PURCHASING' : 'WAREHOUSE' };
      const { source, replacement } = await lockCorrectionBatches(client, sourceActor, item.source_batch_id, item.replacement_batch_id);
      requireState(source.status === 'COMMITTED' && source.kind === replacement.kind && source.cutoff_id === replacement.cutoff_id,
        'Sumber koreksi berubah atau tidak lagi memenuhi syarat.');

      const updated = await client.query(
        `UPDATE correction_requests SET state=$2,version=version+1,updated_at=CURRENT_TIMESTAMP,
           reviewed_revision=$3,reviewed_by=$4,reviewed_at=CURRENT_TIMESTAMP,review_reason=$5
         WHERE id=$1 AND state='REQUESTED' AND version=$6`,
        [id, input.decision, item.revision, actor.actor_id, input.reason, item.version],
      );
      requireState(updated.rowCount === 1, 'State koreksi berubah.');
      if (input.decision === 'REJECTED') {
        await cancelReplacement(client, context, item, replacement);
      } else {
        requireState(item.evidence_reference && item.evidence_reference === replacement.source_reference &&
          item.source_hash === source.source_hash && item.replacement_source_hash === replacement.source_hash,
        'Bukti koreksi sumber tidak lengkap.');
        if (source.preview_fingerprint !== item.source_preview_fingerprint) throw stalePreview();
        if (item.replacement_preview_fingerprint !== input.preview_fingerprint) throw stalePreview();
        const before = await PostgresImportStagingRepository.readRows(client, source.batch_id);
        const after = await PostgresImportStagingRepository.readRows(client, replacement.batch_id);
        const targetRows = item.source_row_id ? before.filter((row) => row.id === item.source_row_id) : before;
        const currentBefore = JSON.parse(JSON.stringify(normalizedSnapshot(source, targetRows)));
        const currentAfter = JSON.parse(JSON.stringify(normalizedSnapshot(replacement, after)));
        if (stableJson(currentBefore) !== stableJson(item.before_values) ||
            stableJson(currentAfter) !== stableJson(item.after_values)) throw stalePreview();
        const effect = committedSupersession(source, replacement, before, after, item.source_row_id ?? undefined);
        requireState((effect.replacementRow?.id ?? null) === item.replacement_row_id, 'Target baris pengganti berubah.');
        await this.markApplied(client, id, replacement.batch_id, actor.actor_id, item.version + 1, 'APPROVED');
        const commit = { actor, batchId: replacement.batch_id, correlationId: context.correlationId,
          idempotencyKey: context.key, previewFingerprint: input.preview_fingerprint, warningSetHash: input.warning_set_hash };
        const checkedWriter: DomainCommitWriter = {
          ...DOMAIN_COMMIT_WRITERS[item.kind],
          async write(writerClient, writerContext) {
            await assertCurrentInboundTarget(writerClient, source, item.source_row_id, effect.replacementRow);
            if (!effect.expectedReleaseRef) return DOMAIN_COMMIT_WRITERS[item.kind].write(writerClient, writerContext);
            const inserted = await writerClient.query(
              `INSERT INTO inbound_release_revisions(inbound_id,correction_id,warehouse_id,mode,source_row_id,release_date,effective_at)
               SELECT i.id,c.id,c.warehouse_id,c.mode,r.replacement_row_id,(s.normalized_payload->>'release_date')::date,c.effective_at
               FROM correction_requests c
               JOIN inbound_references i ON i.source_row_id=c.source_row_id AND i.warehouse_id=c.warehouse_id AND i.mode=c.mode
               JOIN correction_revisions r ON r.request_id=c.id AND r.revision=c.reviewed_revision
               JOIN staging_rows s ON s.id=r.replacement_row_id AND s.batch_id=r.replacement_batch_id
               WHERE c.id=$1 AND i.source_ref=$2`,
              [id, effect.expectedReleaseRef],
            );
            requireState(inserted.rowCount === 1, 'Target revisi release berubah.');
          },
        };
        await finalizeImportBatch(client, replacement, commit, { ...DOMAIN_COMMIT_WRITERS, [item.kind]: checkedWriter },
          effect.expectedReleaseRef);
        await client.query(
          "INSERT INTO correction_recompute_jobs(correction_id,warehouse_id,mode,domain) VALUES ($1,$2,'UJI',$3)",
          [id, warehouseId, item.kind === 'STOCK' || item.kind === 'COUNT' ? 'RECONCILIATION' : 'INBOUND'],
        );
      }
      const result = await readCorrection(client, actor, warehouseId, id, 'review');
      return { result: correctionSummary(result), change: changeFor(result) };
    }));
  }

  apply(context: MutationContext, id: string, input: ApplyCorrectionRequest) {
    return this.transition(context, id, 'correction.apply', [String(input.expected_version), input.preview_fingerprint,
      input.warning_set_hash ?? '', [...new Set(input.acknowledged_warnings ?? [])].sort()], async (_client, item) => {
      assertVersion(item, input.expected_version);
      requireState(item.workflow_kind === 'COMMITTED' && item.state === 'APPLIED', 'Revisi diterapkan melalui review Management.');
      if (item.replacement_preview_fingerprint !== input.preview_fingerprint) throw stalePreview();
      return false;
    });
  }

  private transition(
    context: MutationContext, id: string, operation: WorkflowAuditAction, fields: readonly (string | boolean | readonly string[])[],
    mutate: (client: PoolClient, item: StoredCorrection) => Promise<boolean>,
  ) {
    return runMutation(this.pool, (client) => executeWorkflowMutation(
      client, workflowRequest(context, operation, [id, ...fields]), async () => {
        requirePermission(context.actor.role, 'correction.request');
        const item = await readCorrection(client, context.actor, context.warehouseId, id, 'owner', true);
        await lockActor(client, context);
        return item;
      }, () => false, async (item) => {
        if (!await mutate(client, item)) return { result: correctionSummary(item), change: null };
        const updated = await readCorrection(client, context.actor, context.warehouseId, id, 'owner');
        return { result: correctionSummary(updated), change: changeFor(updated) };
      },
    ));
  }

  private async markApplied(client: PoolClient, id: string, batchId: string, actorId: string, version: number, state: 'REQUESTED' | 'APPROVED') {
    const updated = await client.query(
      `WITH application AS (SELECT clock_timestamp() AS recorded_at)
       UPDATE correction_requests SET state='APPLIED', version=version+1, replacement_batch_id=$2, applied_by=$3,
         applied_at=application.recorded_at, effective_at=application.recorded_at, updated_at=application.recorded_at
       FROM application WHERE id=$1 AND state=$4 AND version=$5`, [id, batchId, actorId, state, version],
    );
    requireState(updated.rowCount === 1, 'State koreksi berubah.');
  }
}
