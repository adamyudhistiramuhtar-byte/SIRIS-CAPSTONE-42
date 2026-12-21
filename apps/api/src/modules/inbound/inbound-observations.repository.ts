import type { Pool } from 'pg';
import { BUSINESS_TIME_ZONE } from '../../shared/business-time.js';
import { withTransaction } from '../../shared/db/transaction.js';
import type {
  CommitmentEventInput, InboundExceptionInput, ReceivingEventInput,
} from './inbound-assessment.js';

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
  release_date: string | null;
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
  pool: Pool, warehouseId: string, asOf: string, filter: { supplierCode?: string } = {},
) {
  return withTransaction(pool, 'REPEATABLE READ READ ONLY', async (client) => {
    const inboundMeta = new Map<string, InboundMetadata>();
    const inputs: InboundExceptionInput[] = [];
    let after: string | null = null;
    for (;;) {
      const { rows: inbound }: { rows: InboundMetadata[] } = await client.query<InboundMetadata>(
        `SELECT ir.id::text, ir.source_ref, ir.requested_date::text, ir.expected_quantity::text,
                ir.uom, ir.supplier_id::text, ir.material_id::text, ir.release_date::text,
                COALESCE(ir.supplier_code_at_import, src.normalized_payload->>'supplier_code') AS supplier_code,
                ir.supplier_name_at_import AS supplier_name,
                COALESCE(ir.material_code_at_import, src.normalized_payload->>'material_code') AS material_code
         FROM inbound_references ir LEFT JOIN staging_rows src ON src.id=ir.source_row_id
           AND EXISTS (SELECT 1 FROM import_batches b WHERE b.id=src.batch_id
                       AND b.warehouse_id=ir.warehouse_id AND b.mode=ir.mode AND b.kind='EXPECTED')
         WHERE ir.warehouse_id=$1 AND ir.mode='UJI' AND ($2::uuid IS NULL OR ir.id>$2)
           AND ($3::text IS NULL OR COALESCE(ir.supplier_code_at_import,src.normalized_payload->>'supplier_code')=$3)
         ORDER BY ir.id LIMIT 200`,
        [warehouseId, after, filter.supplierCode ?? null],
      );
      if (inbound.length === 0) break;
      const ids = inbound.map((row) => row.id);
      const { rows: commitments } = await client.query<CommitmentEventInput & { inbound_id: string }>(
        `SELECT ce.inbound_id::text, ce.event_ref, ce.event_type, ce.promised_date::text,
                to_char(ce.event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS event_at
         FROM commitment_events ce JOIN inbound_references ir ON ir.id=ce.inbound_id
         WHERE ir.warehouse_id=$1 AND ir.mode='UJI' AND ir.id=ANY($3::uuid[])
           AND ce.event_at < (($2::date + 1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')
         ORDER BY ce.event_at, ce.event_ref`,
        [warehouseId, asOf, ids],
      );
      const { rows: receipts } = await client.query<ReceivingEventInput & { inbound_id: string }>(
        `SELECT re.inbound_id::text, re.event_ref, re.received_quantity::text, re.uom,
                to_char(re.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS received_at,
                re.is_closing, re.closing_reference, target.event_ref AS supersedes_event_ref,
                to_char(re.correction_event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS correction_event_at
         FROM receiving_events re JOIN inbound_references ir ON ir.id=re.inbound_id
         LEFT JOIN receiving_events target ON target.id=re.supersedes_receiving_id AND target.inbound_id=re.inbound_id
         WHERE ir.warehouse_id=$1 AND ir.mode='UJI' AND ir.id=ANY($3::uuid[])
           AND COALESCE(re.correction_event_at,re.received_at) < (($2::date + 1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')
         ORDER BY COALESCE(re.correction_event_at,re.received_at), re.event_ref`,
        [warehouseId, asOf, ids],
      );
      const commitmentByInbound = groupByInbound<CommitmentEventInput>(commitments);
      const receiptsByInbound = groupByInbound<ReceivingEventInput>(receipts);
      const batch = inbound.map((row): InboundExceptionInput => ({
        inbound_id: row.id,
        requested_date: row.requested_date,
        expected_quantity: row.expected_quantity,
        expected_uom: row.uom,
        supplier_id: row.supplier_id,
        material_id: row.material_id,
        release_date: row.release_date,
        reference_missing: row.supplier_code === null || row.material_code === null,
        source_coverage: 'UNKNOWN',
        commitment_events: commitmentByInbound.get(row.id) ?? [],
        receiving_events: receiptsByInbound.get(row.id) ?? [],
        as_of: asOf,
      }));
      for (const row of inbound) inboundMeta.set(row.id, row);
      inputs.push(...batch);
      if (inbound.length < 200) break;
      after = inbound[inbound.length - 1].id;
    }
    return { inputs, inboundMeta };
  });
}
