import type { Pool } from 'pg';
import { BUSINESS_TIME_ZONE } from '../../shared/business-time.js';

interface HistoryItem {
  inbound_id: string;
  source_ref: string;
  event_ref: string | null;
  event_type: string;
  promised_date: string | null;
  occurred_at: Date;
  occurred_at_exact: string;
  event_id: string;
  source_row_id: string | null;
  sort_source_row_id: string;
  source_batch_id: string | null;
  source_hash: string | null;
  source_actor_id: string | null;
  source_adapter_version: string | null;
  source_row_number: number | null;
  source_physical_row: number | null;
  source_sheet_index: number | null;
  recorded_at: string;
  physical_occurrence_at: string | null;
  correction_event_at: string | null;
  supersedes_event_ref: string | null;
  receipt_status: 'ACTIVE' | 'SUPERSEDED' | 'OUTSIDE_LIFECYCLE' | null;
  closing_reference: string | null;
  received_quantity: string | null;
  uom: string | null;
  is_closing: boolean | null;
  material_code: string | null;
  material_name: string | null;
  supplier_code: string | null;
  po_ref: string | null;
  order_date: string | null;
  reference_uom: string;
  requested_date: string;
  expected_quantity: string;
  release_date: string | null;
}

export type HistoryBoundary = readonly [timestamp: string, sourceRowId: string, eventType: string, eventId: string];

export async function readInboundHistory(
  pool: Pick<Pool, 'query'>,
  scope: { warehouseId: string; mode: 'UJI'; from?: string; to?: string; asOf: string; inboundIds?: readonly string[];
    sourceBatchId?: string; sourceActorId?: string },
  pageSize: number,
  boundary?: HistoryBoundary,
): Promise<HistoryItem[]> {
  const conditions: string[] = ['x.occurred_at < cutoff.end_at'];
  const values: unknown[] = [scope.warehouseId, scope.mode, scope.asOf, scope.inboundIds ?? null];
  const { rows: [schema] } = await pool.query<{ available: boolean }>(
    "SELECT to_regclass('inbound_release_revisions') IS NOT NULL AS available",
  );
  const eligibleRevision = (sourceRow: string) => schema?.available
    ? `AND NOT EXISTS (
         SELECT 1 FROM correction_revisions revision JOIN correction_requests c
           ON c.id=revision.request_id AND c.reviewed_revision=revision.revision
         WHERE revision.replacement_row_id=${sourceRow} AND c.state='APPLIED'
           AND c.mode=r.mode AND c.warehouse_id=r.warehouse_id AND c.effective_at>=cutoff.end_at
       )`
    : '';
  if (scope.from) {
    values.push(scope.from);
    conditions.push(`x.occurred_at >= ($${values.length}::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')`);
  }
  if (scope.to) {
    values.push(scope.to);
    conditions.push(`x.occurred_at < (($${values.length}::date + 1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')`);
  }
  if (scope.sourceBatchId) {
    values.push(scope.sourceBatchId);
    conditions.push(`b.id = $${values.length}::uuid`);
  }
  if (scope.sourceActorId) {
    values.push(scope.sourceActorId);
    conditions.push(`b.created_by = $${values.length}::uuid`);
  }
  if (boundary) {
    const position = values.length + 1;
    values.push(...boundary);
    conditions.push(`(x.occurred_at, x.source_row_id, x.event_type, x.event_id)
      < ($${position}::timestamptz, $${position + 1}::uuid, $${position + 2}::text, $${position + 3}::uuid)`);
  }
  values.push(pageSize);

  const result = await pool.query<HistoryItem>(
    `WITH cutoff AS (
       SELECT (($3::date + 1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}') AS end_at
     ), scoped AS (
       SELECT * FROM inbound_references WHERE warehouse_id = $1 AND mode = $2 AND ($4::uuid[] IS NULL OR id=ANY($4))
     ), events AS (
       SELECT c.inbound_id, c.id AS event_id, c.event_ref, c.event_type::text,
              c.promised_date, c.event_at AS occurred_at, c.source_row_id, c.created_at AS recorded_at,
              NULL::numeric AS received_quantity, NULL::text AS uom, NULL::boolean AS is_closing,
              NULL::text AS closing_reference, NULL::timestamptz AS physical_at,
              NULL::timestamptz AS correction_at, NULL::text AS supersedes_event_ref
       FROM commitment_events c JOIN scoped r ON r.id = c.inbound_id CROSS JOIN cutoff
       WHERE TRUE ${eligibleRevision('c.source_row_id')}
       UNION ALL
       SELECT e.inbound_id, e.id, e.event_ref, 'RECEIVING', NULL::date,
              COALESCE(e.correction_event_at,e.received_at), e.source_row_id, e.created_at,
              e.received_quantity, e.uom, e.is_closing, e.closing_reference::text,
              e.received_at, e.correction_event_at, target.event_ref::text
       FROM receiving_events e JOIN scoped r ON r.id = e.inbound_id CROSS JOIN cutoff
       LEFT JOIN receiving_events target ON target.id=e.supersedes_receiving_id AND target.inbound_id=e.inbound_id
       WHERE TRUE ${eligibleRevision('e.source_row_id')}
       UNION ALL
       SELECT r.id, r.id, NULL::text, 'EXPECTED', NULL::date,
              r.requested_date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}',
              r.source_row_id, r.created_at, NULL::numeric, NULL::text, NULL::boolean,
              NULL::text, NULL::timestamptz, NULL::timestamptz, NULL::text
       FROM scoped r
     )
     SELECT x.inbound_id::text, r.source_ref, x.event_ref, x.event_type, x.promised_date::text,
            x.occurred_at,
            to_char(x.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at_exact,
            to_char(x.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS recorded_at,
            to_char(x.physical_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS physical_occurrence_at,
            to_char(x.correction_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS correction_event_at,
            x.supersedes_event_ref, x.closing_reference,
            CASE WHEN x.event_type = 'RECEIVING' THEN
              CASE WHEN EXISTS (
                SELECT 1 FROM receiving_events closing
                WHERE closing.inbound_id=x.inbound_id AND closing.is_closing
                  AND btrim(COALESCE(closing.closing_reference,'')) <> '' AND closing.received_at < x.occurred_at
              ) THEN 'OUTSIDE_LIFECYCLE' WHEN EXISTS (
                SELECT 1 FROM receiving_events later
                WHERE later.inbound_id=x.inbound_id AND later.supersedes_receiving_id=x.event_id
                  AND later.correction_event_at < cutoff.end_at ${eligibleRevision('later.source_row_id')}
              ) THEN 'SUPERSEDED' ELSE 'ACTIVE' END
            END AS receipt_status,
            x.event_id::text, x.source_row_id::text AS sort_source_row_id,
            CASE WHEN b.id IS NOT NULL THEN x.source_row_id::text END AS source_row_id,
            b.id::text AS source_batch_id, b.source_hash, b.created_by::text AS source_actor_id, b.source_adapter_version,
            CASE WHEN b.id IS NOT NULL THEN src.row_number END AS source_row_number,
            CASE WHEN b.id IS NOT NULL AND src.raw_payload#>>'{source_position,physical_row}' ~ '^[1-9][0-9]{0,8}$'
              THEN (src.raw_payload#>>'{source_position,physical_row}')::int END AS source_physical_row,
            CASE WHEN b.id IS NOT NULL AND src.raw_payload#>>'{source_position,sheet_index}'='1' THEN 1 END AS source_sheet_index,
            x.received_quantity::text, x.uom, x.is_closing,
            COALESCE(r.material_code_at_import, expected_src.normalized_payload->>'material_code') AS material_code,
            material.name AS material_name,
            COALESCE(r.supplier_code_at_import, expected_src.normalized_payload->>'supplier_code') AS supplier_code,
            expected_src.normalized_payload->>'po_ref' AS po_ref,
            expected_src.normalized_payload->>'order_date' AS order_date,
            r.uom AS reference_uom, r.requested_date::text, r.expected_quantity::text, r.release_date::text
     FROM events x CROSS JOIN cutoff
     JOIN scoped r ON r.id = x.inbound_id
     LEFT JOIN materials material ON material.id=r.material_id AND material.mode=r.mode
     LEFT JOIN staging_rows expected_src ON expected_src.id=r.source_row_id
       AND EXISTS (SELECT 1 FROM import_batches source_batch WHERE source_batch.id=expected_src.batch_id
                   AND source_batch.warehouse_id=r.warehouse_id AND source_batch.mode=r.mode
                   AND source_batch.kind='EXPECTED' AND source_batch.status='COMMITTED')
     LEFT JOIN staging_rows src ON src.id=x.source_row_id
     LEFT JOIN import_batches b ON b.id=src.batch_id AND b.mode=r.mode AND b.warehouse_id=r.warehouse_id AND b.status='COMMITTED'
       AND b.kind=CASE WHEN x.event_type IN ('INITIAL','CHANGE') THEN 'COMMITMENT' ELSE x.event_type END
     WHERE ${conditions.join(' AND ')}
     ORDER BY x.occurred_at DESC, x.source_row_id DESC, x.event_type DESC, x.event_id DESC
     LIMIT $${values.length}`,
    values,
  );
  return result.rows;
}
