import type { Pool, PoolClient } from 'pg';
import { BUSINESS_TIME_ZONE } from '../../shared/business-time.js';
import { withTransaction } from '../../shared/db/transaction.js';
import type { CommitmentEventInput, InboundExceptionInput, ReceivingEventInput } from './inbound-assessment.js';

export interface InboundMetadata {
  id: string;
  source_ref: string;
  requested_date: string;
  expected_quantity: string;
  uom: string;
  supplier_id: string;
  material_id: string;
  supplier_code: string | null;
  supplier_name: string | null;
  material_code: string | null;
  material_name: string | null;
  order_date: string | null;
  po_ref: string | null;
  line_ref: string | null;
  release_date: string | null;
}

export interface InboundObservationFilter {
  supplierCode?: string;
  inboundId?: string;
  itemCode?: string;
  itemName?: string;
  sourceReference?: string;
  poReference?: string;
  recordedThrough?: string;
}

function groupByInbound<T>(rows: Array<T & { inbound_id: string }>): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const { inbound_id: inboundId, ...value } of rows) {
    const group = groups.get(inboundId) ?? [];
    group.push(value as T);
    groups.set(inboundId, group);
  }
  return groups;
}

export function readUjiInboundObservations(
  pool: Pool, warehouseId: string, asOf: string, filter: InboundObservationFilter = {},
) {
  return withTransaction(pool, 'REPEATABLE READ READ ONLY', (client) =>
    readInboundObservations(client, warehouseId, asOf, filter),
  );
}

export async function readInboundObservations(
  client: PoolClient, warehouseId: string, asOf: string, filter: InboundObservationFilter = {},
) {
  const { rows: [schema] } = await client.query<{ available: boolean }>(
    "SELECT to_regclass('inbound_release_revisions') IS NOT NULL AS available",
  );
  const endOfDay = `(($2::date + 1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')`;
  const releaseDate = schema?.available
    ? `COALESCE((SELECT rev.release_date FROM inbound_release_revisions rev
         WHERE rev.inbound_id=ir.id AND rev.warehouse_id=ir.warehouse_id AND rev.mode=ir.mode
           AND rev.effective_at < ${endOfDay}
           AND ($4::timestamptz IS NULL OR rev.effective_at <= $4)), ir.release_date)`
    : 'ir.release_date';
  // Only UC-17 replacements have a separate approval boundary. Event time still orders events within that boundary.
  const correctionApproval = (sourceAlias: 'ce' | 're') => schema?.available
    ? `LEFT JOIN LATERAL (
         SELECT c.effective_at FROM correction_revisions revision JOIN correction_requests c
           ON c.id=revision.request_id AND c.reviewed_revision=revision.revision
         WHERE revision.replacement_row_id=${sourceAlias}.source_row_id
           AND c.mode=ir.mode AND c.warehouse_id=ir.warehouse_id AND c.state='APPLIED'
       ) approval ON true`
    : 'LEFT JOIN LATERAL (SELECT NULL::timestamptz AS effective_at) approval ON true';
  const inboundMeta = new Map<string, InboundMetadata>();
  const inputs: InboundExceptionInput[] = [];
  let after: string | null = null;
  for (;;) {
    const { rows: inbound }: { rows: InboundMetadata[] } = await client.query<InboundMetadata>(
      `SELECT ir.id::text, ir.source_ref, ir.requested_date::text, ir.expected_quantity::text,
              ir.uom, ir.supplier_id::text, ir.material_id::text, (${releaseDate})::text AS release_date,
              COALESCE(ir.supplier_code_at_import, src.normalized_payload->>'supplier_code') AS supplier_code,
              ir.supplier_name_at_import AS supplier_name,
              COALESCE(ir.material_code_at_import, src.normalized_payload->>'material_code') AS material_code,
              material.name AS material_name, src.normalized_payload->>'order_date' AS order_date,
              src.normalized_payload->>'po_ref' AS po_ref, src.normalized_payload->>'line_ref' AS line_ref
       FROM inbound_references ir LEFT JOIN staging_rows src ON src.id=ir.source_row_id
         AND EXISTS (SELECT 1 FROM import_batches b WHERE b.id=src.batch_id
                     AND b.warehouse_id=ir.warehouse_id AND b.mode=ir.mode AND b.kind='EXPECTED' AND b.status='COMMITTED')
       LEFT JOIN materials material ON material.id=ir.material_id AND material.mode=ir.mode
       WHERE ir.warehouse_id=$1 AND ir.mode='UJI' AND ($3::uuid IS NULL OR ir.id>$3)
         AND $2::date IS NOT NULL
         AND ($4::timestamptz IS NULL OR ir.created_at<=$4)
         AND ($5::text IS NULL OR COALESCE(ir.supplier_code_at_import,src.normalized_payload->>'supplier_code')=$5)
         AND ($6::uuid IS NULL OR ir.id=$6)
         AND ($7::text IS NULL OR COALESCE(ir.material_code_at_import,src.normalized_payload->>'material_code')=$7)
         AND ($8::text IS NULL OR strpos(lower(material.name),lower($8))>0)
         AND ($9::text IS NULL OR ir.source_ref=$9)
         AND ($10::text IS NULL OR src.normalized_payload->>'po_ref'=$10)
       ORDER BY ir.id LIMIT 200`,
      [warehouseId, asOf, after, filter.recordedThrough ?? null, filter.supplierCode ?? null,
        filter.inboundId ?? null, filter.itemCode ?? null, filter.itemName ?? null, filter.sourceReference ?? null, filter.poReference ?? null],
    );
    if (!inbound.length) break;
    const ids = inbound.map((row) => row.id);
    const values = [warehouseId, asOf, ids, filter.recordedThrough ?? null];
    const { rows: commitments } = await client.query<CommitmentEventInput & { inbound_id: string }>(
      `SELECT ce.inbound_id::text, ce.event_ref, ce.event_type, ce.promised_date::text,
              to_char(ce.event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS event_at
       FROM commitment_events ce JOIN inbound_references ir ON ir.id=ce.inbound_id
       ${correctionApproval('ce')}
       WHERE ir.warehouse_id=$1 AND ir.mode='UJI' AND ir.id=ANY($3::uuid[])
         AND ce.event_at < ${endOfDay} AND (approval.effective_at IS NULL OR approval.effective_at<${endOfDay})
         AND ($4::timestamptz IS NULL OR COALESCE(approval.effective_at,ce.created_at)<=$4)
       ORDER BY ce.event_at, ce.event_ref`,
      values,
    );
    const { rows: receipts } = await client.query<ReceivingEventInput & { inbound_id: string }>(
      `SELECT re.inbound_id::text, re.event_ref, re.received_quantity::text, re.uom,
              to_char(re.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS received_at,
              src.normalized_payload->>'physical_delivery_ref' AS physical_delivery_ref,
              re.is_closing, re.closing_reference, target.event_ref AS supersedes_event_ref,
              to_char(re.correction_event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS correction_event_at
       FROM receiving_events re JOIN inbound_references ir ON ir.id=re.inbound_id
       LEFT JOIN staging_rows src ON src.id=re.source_row_id
         AND EXISTS (SELECT 1 FROM import_batches b WHERE b.id=src.batch_id AND b.kind='RECEIVING'
           AND b.warehouse_id=ir.warehouse_id AND b.mode=ir.mode AND b.status='COMMITTED')
       LEFT JOIN receiving_events target ON target.id=re.supersedes_receiving_id AND target.inbound_id=re.inbound_id
       ${correctionApproval('re')}
       WHERE ir.warehouse_id=$1 AND ir.mode='UJI' AND ir.id=ANY($3::uuid[])
         AND COALESCE(re.correction_event_at,re.received_at) < ${endOfDay}
         AND (approval.effective_at IS NULL OR approval.effective_at<${endOfDay})
         AND ($4::timestamptz IS NULL OR COALESCE(approval.effective_at,re.created_at)<=$4)
       ORDER BY COALESCE(re.correction_event_at,re.received_at), re.event_ref`,
      values,
    );
    const commitmentByInbound = groupByInbound<CommitmentEventInput>(commitments);
    const receiptsByInbound = groupByInbound<ReceivingEventInput>(receipts);
    for (const row of inbound) {
      inboundMeta.set(row.id, row);
      inputs.push({
        inbound_id: row.id, requested_date: row.requested_date, expected_quantity: row.expected_quantity,
        expected_uom: row.uom, supplier_id: row.supplier_id, material_id: row.material_id, release_date: row.release_date,
        reference_missing: row.supplier_code === null || row.material_code === null, source_coverage: 'UNKNOWN',
        commitment_events: commitmentByInbound.get(row.id) ?? [], receiving_events: receiptsByInbound.get(row.id) ?? [],
        as_of: asOf,
      });
    }
    if (inbound.length < 200) break;
    after = inbound[inbound.length - 1].id;
  }
  return { inputs, inboundMeta };
}
