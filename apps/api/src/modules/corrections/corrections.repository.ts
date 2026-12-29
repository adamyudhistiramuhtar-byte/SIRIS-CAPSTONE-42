import type { CorrectionDetailDto, CorrectionFilters } from '@siris/contracts';
import type { PoolClient } from 'pg';
import { allowedImportKinds } from '../../auth/permissions.js';
import { NotFoundError } from '../../errors/app-error.js';
import type { BusinessValidationIssue } from '../import-validation/types.js';
import { PostgresImportStagingRepository, type PersistedBatch } from '../imports/import-staging.repository.js';
import type { StageActor } from '../imports/staging-contract.js';

export async function readCorrections(
  client: PoolClient, actor: StageActor, warehouseId: string, id: string | null, filters: CorrectionFilters, lock = false,
) {
  const { rows } = await client.query<Omit<CorrectionDetailDto, 'actions' | 'preview_issues'> & {
    preview_current: boolean; diagnostics: readonly BusinessValidationIssue[];
  }>(
    `SELECT c.id::text, c.warehouse_id::text, c.mode, c.state, c.version, c.workflow_kind, c.requested_by::text,
        to_char(c.effective_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS effective_at,
        to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
        to_char(c.reviewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS reviewed_at,
        to_char(c.cancelled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cancelled_at,
        c.source_batch_id::text, c.source_row_id::text, c.reviewed_by::text, c.review_reason, c.cancellation_reason,
        b.kind, b.source_reference, b.source_hash, r.replacement_batch_id::text, r.replacement_row_id::text,
        replacement.source_hash AS replacement_source_hash, replacement.source_reference AS replacement_source_reference,
        r.preview_fingerprint AS replacement_preview_fingerprint, r.source_preview_fingerprint, r.revision, r.reason, r.evidence_reference,
        p.warning_set_hash, j.status AS recompute_status, j.failure_code AS recompute_failure_code,
        p.result->>'status' AS preview_status, (p.result->>'warningCount')::int AS preview_warning_count,
        to_char(p.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS preview_expires_at,
        (replacement.preview_fingerprint IS NOT DISTINCT FROM p.fingerprint AND p.expires_at > clock_timestamp()
          AND replacement.status='VALIDATED') AS preview_current,
        CASE WHEN $4::uuid IS NULL THEN '[]'::jsonb ELSE p.result->'issues' END AS diagnostics,
        CASE WHEN $4::uuid IS NULL THEN '{}'::jsonb ELSE r.before_values END AS before_values,
        CASE WHEN $4::uuid IS NULL THEN '{}'::jsonb ELSE r.after_values END AS after_values
     FROM correction_requests c
     JOIN import_batches b ON b.id=c.source_batch_id AND b.warehouse_id=c.warehouse_id AND b.mode=c.mode
     JOIN LATERAL (
        SELECT * FROM correction_revisions WHERE request_id=c.id ORDER BY revision DESC LIMIT 1
     ) r ON true
     JOIN import_batches replacement ON replacement.id=r.replacement_batch_id
        AND replacement.warehouse_id=c.warehouse_id AND replacement.mode=c.mode AND replacement.kind=b.kind
     JOIN import_preview_revisions p ON p.batch_id=r.replacement_batch_id AND p.fingerprint=r.preview_fingerprint
     LEFT JOIN correction_recompute_jobs j ON j.correction_id=c.id AND j.warehouse_id=c.warehouse_id AND j.mode=c.mode
     WHERE c.mode='UJI' AND c.warehouse_id=$1 AND b.created_by=c.requested_by AND replacement.created_by=c.requested_by
        AND (($6::text='owner' AND c.requested_by=$2 AND b.kind=ANY($3::text[]))
          OR ($6='review' AND c.requested_by<>$2 AND c.workflow_kind='COMMITTED' AND b.status='COMMITTED'))
        AND ($4::uuid IS NULL OR c.id=$4)
        AND ($7::text IS NULL OR b.kind=$7) AND ($8::text IS NULL OR c.state=$8)
        AND ($9::text IS NULL OR b.source_reference=$9) AND ($10::uuid IS NULL OR c.requested_by=$10)
        AND ($11::date IS NULL OR c.created_at >= ($11::date::timestamp AT TIME ZONE 'Asia/Jakarta'))
        AND ($12::date IS NULL OR c.created_at < (($12::date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
        AND ($13::timestamptz IS NULL OR (c.created_at,c.id) < ($13::timestamptz,$14::uuid))
     ORDER BY c.created_at DESC, c.id DESC LIMIT $5 ${lock ? 'FOR UPDATE OF c' : ''}`,
    [warehouseId, actor.actor_id, allowedImportKinds(actor.role), id, filters.limit, filters.view,
      filters.kind ?? null, filters.state ?? null, filters.source_reference ?? null, filters.requested_by ?? null,
      filters.from ?? null, filters.to ?? null, filters.before_at ?? null, filters.before_id ?? null],
  );
  return rows;
}

export async function readCorrection(
  client: PoolClient, actor: StageActor, warehouseId: string, id: string, view: CorrectionFilters['view'], lock = false,
) {
  const [item] = await readCorrections(client, actor, warehouseId, id, { view, limit: 1 }, lock);
  if (!item) throw new NotFoundError('Koreksi UJI tidak ditemukan.');
  return item;
}

export async function lockCorrectionBatches(
  client: PoolClient, actor: StageActor, sourceId: string, replacementId: string,
): Promise<{ source: PersistedBatch; replacement: PersistedBatch }> {
  const ids = [sourceId, replacementId].sort();
  const first = await PostgresImportStagingRepository.findOwnedBatch(client, ids[0], actor, true);
  const second = await PostgresImportStagingRepository.findOwnedBatch(client, ids[1], actor, true);
  if (!first || !second) throw new NotFoundError('Batch koreksi UJI tidak ditemukan.');
  return first.batch_id === sourceId ? { source: first, replacement: second } : { source: second, replacement: first };
}

export async function cancelImportDraft(client: PoolClient, id: string, actorId: string): Promise<boolean> {
  const result = await client.query(
    `UPDATE import_batches SET status='CANCELLED', preview_state=NULL, preview_fingerprint=NULL,
      preview_expires_at=NULL, updated_at=CURRENT_TIMESTAMP
      WHERE id=$1 AND mode='UJI' AND created_by=$2 AND status IN ('STAGED','VALIDATED')`, [id, actorId],
  );
  return result.rowCount === 1;
}
