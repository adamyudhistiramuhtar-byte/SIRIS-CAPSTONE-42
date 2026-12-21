import type { Pool } from 'pg';

interface WorkOrderScope {
  warehouseId: string;
  workOrderRef?: string;
  materialCode?: string;
  after?: { workOrder: string; materialCode: string; uom: string; id: string };
  limit: number;
}

export async function listWorkOrderMaterials(pool: Pool, scope: WorkOrderScope) {
  const after = scope.after;
  return (await pool.query<{
    id: string; work_order_ref: string; material_code: string; material_name: string;
    material_id: string; required_quantity: string; uom: string; recorded_at: Date;
  }>(
    `SELECT w.id::text, w.work_order_ref, m.code AS material_code, m.name AS material_name,
            m.id::text AS material_id, w.required_quantity::text, w.uom, w.created_at AS recorded_at
     FROM work_order_materials w JOIN materials m ON m.id=w.material_id AND m.mode=w.data_status
     WHERE w.warehouse_id=$1 AND w.data_status='UJI'
       AND ($2::text IS NULL OR w.work_order_ref=$2)
       AND ($3::text IS NULL OR m.code=$3)
       AND ($7::uuid IS NULL OR (w.work_order_ref,m.code,w.uom,w.id)>($4,$5,$6,$7))
     ORDER BY w.work_order_ref,m.code,w.uom,w.id LIMIT $8`,
    [scope.warehouseId, scope.workOrderRef ?? null, scope.materialCode ?? null,
      after?.workOrder ?? null, after?.materialCode ?? null, after?.uom ?? null, after?.id ?? null, scope.limit + 1],
  )).rows;
}
