import type { Pool } from 'pg';
import { BUSINESS_TIME_ZONE } from '../../shared/business-time.js';

interface WorkOrderScope {
  warehouseId: string;
  workOrderRef?: string;
  materialCode?: string;
  inboundRef?: string;
  after?: { workOrder: string; materialCode: string; uom: string; id: string };
  limit: number;
}

type Database = Pick<Pool, 'query'>;
const workOrderSource = `FROM work_order_materials w JOIN materials m ON m.id=w.material_id AND m.mode=w.data_status`;
const provenanceLinks = `LEFT JOIN work_order_material_provenance p
       ON p.work_order_material_id=w.id AND p.warehouse_id=w.warehouse_id AND p.mode=w.data_status
     LEFT JOIN import_batches b ON b.id=p.source_batch_id AND b.warehouse_id=p.warehouse_id AND b.mode=p.mode
       AND b.kind='STOCK' AND b.status='COMMITTED'
     LEFT JOIN inbound_references i ON i.id=p.inbound_id AND i.warehouse_id=p.warehouse_id AND i.mode=p.mode
       AND i.material_id=w.material_id AND i.uom=w.uom AND b.id IS NOT NULL`;

async function hasWorkOrderProvenance(database: Database) {
  const { rows: [schema] } = await database.query<{ available: boolean }>(
    "SELECT to_regclass('work_order_material_provenance') IS NOT NULL AS available",
  );
  return schema?.available === true;
}

export async function listWorkOrderMaterials(database: Database, scope: WorkOrderScope) {
  const after = scope.after;
  const sourceAvailable = await hasWorkOrderProvenance(database);
  const provenanceColumns = sourceAvailable
    ? `b.id::text AS source_batch_id,b.source_hash,p.source_row_id::text,i.source_ref AS inbound_source_ref`
    : `NULL::text AS source_batch_id,NULL::text AS source_hash,NULL::text AS source_row_id,NULL::text AS inbound_source_ref`;
  const inboundFilter = sourceAvailable ? '($9::text IS NULL OR i.source_ref=$9)' : '$9::text IS NULL';
  return (await database.query<{
    id: string; work_order_ref: string; material_code: string; material_name: string;
    material_id: string; required_quantity: string; uom: string; recorded_at: Date;
    source_batch_id: string | null; source_hash: string | null; source_row_id: string | null; inbound_source_ref: string | null;
  }>(
    `SELECT w.id::text, w.work_order_ref, m.code AS material_code, m.name AS material_name,
            m.id::text AS material_id, w.required_quantity::text, w.uom, w.created_at AS recorded_at,
            ${provenanceColumns}
     ${workOrderSource}
     ${sourceAvailable ? provenanceLinks : ''}
     WHERE w.warehouse_id=$1 AND w.data_status='UJI'
       AND ($2::text IS NULL OR w.work_order_ref=$2)
       AND ($3::text IS NULL OR m.code=$3)
       AND ${inboundFilter}
       AND ($7::uuid IS NULL OR (w.work_order_ref,m.code,w.uom,w.id)>($4,$5,$6,$7))
     ORDER BY w.work_order_ref,m.code,w.uom,w.id LIMIT $8`,
    [scope.warehouseId, scope.workOrderRef ?? null, scope.materialCode ?? null,
      after?.workOrder ?? null, after?.materialCode ?? null, after?.uom ?? null, after?.id ?? null, scope.limit + 1,
      scope.inboundRef ?? null],
  )).rows;
}

export async function summarizeWorkOrderMaterials(database: Database, scope: {
  warehouseId: string; from?: string; to: string; materialCode?: string; materialName?: string; inboundRef?: string;
}) {
  const sourceAvailable = await hasWorkOrderProvenance(database);
  const linkedCount = sourceAvailable ? 'count(DISTINCT w.work_order_ref) FILTER (WHERE i.id IS NOT NULL)' : '0';
  const inboundFilter = sourceAvailable ? '($6::text IS NULL OR i.source_ref=$6)' : '$6::text IS NULL';
  const { rows: [summary] } = await database.query<{
    reference_count: number; linked_reference_count: number; latest_recorded_at: string | null;
  }>(
    `SELECT count(DISTINCT w.work_order_ref)::int AS reference_count,
            (${linkedCount})::int AS linked_reference_count,
            to_char(max(w.created_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS latest_recorded_at
     ${workOrderSource}
     ${sourceAvailable ? provenanceLinks : ''}
     WHERE w.warehouse_id=$1 AND w.data_status='UJI'
       AND ($2::date IS NULL OR w.created_at>=($2::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
       AND w.created_at<(($3::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')
       AND ($4::text IS NULL OR m.code=$4)
       AND ($5::text IS NULL OR strpos(lower(m.name),lower($5))>0)
       AND ${inboundFilter}`,
    [scope.warehouseId, scope.from ?? null, scope.to, scope.materialCode ?? null,
      scope.materialName ?? null, scope.inboundRef ?? null],
  );
  return { ...summary, period_basis: 'WORK_ORDER_RECORDED_AT' as const };
}
