import type { Pool } from 'pg';
import { BUSINESS_TIME_ZONE } from '../../shared/business-time.js';
import type { ReconciliationSummary } from './reconciliation-engine.js';

const reconciliationScopeJoins = `
  FROM reconciliation_runs rr
  JOIN stock_snapshots ss ON ss.id=rr.stock_snapshot_id
  JOIN import_batches b ON b.id=ss.batch_id AND b.kind='STOCK'
  JOIN count_sessions cs ON cs.id=rr.count_session_id
  JOIN import_batches cb ON cb.id=cs.batch_id AND cb.kind='COUNT' AND cb.warehouse_id=b.warehouse_id AND cb.mode=b.mode
  LEFT JOIN cutoff_contexts x ON x.id=ss.cutoff_id AND x.id=cs.cutoff_id AND x.id=b.cutoff_id AND x.id=cb.cutoff_id
    AND x.warehouse_id=b.warehouse_id AND x.mode=b.mode`;

const runProjection = `
  rr.id::text, rr.stock_snapshot_id::text, rr.count_session_id::text, rr.rule_version, rr.commit_order::text,
  to_char(rr.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact,
  b.warehouse_id::text, b.mode, b.id::text AS stock_batch_id, cb.id::text AS count_batch_id,
  rr.pair_context, rr.pair_fingerprint, rr.result_summary,
  rr.created_by::text AS created_by,
  x.id::text AS cutoff_id, COALESCE(rr.pair_context->>'cutoff_date',x.cutoff_date::text) AS cutoff_date,
  COALESCE(rr.pair_context->>'cutoff_time',x.cutoff_time::text) AS cutoff_time,
  CASE WHEN rr.pair_fingerprint IS NULL THEN 'LEGACY_UNVERIFIED'
       WHEN x.id IS NULL OR x.status IS DISTINCT FROM rr.pair_context->>'cutoff_status'
         OR x.cutoff_date::text IS DISTINCT FROM rr.pair_context->>'cutoff_date'
         OR x.cutoff_time::text IS DISTINCT FROM rr.pair_context->>'cutoff_time' THEN 'CUTOFF_CHANGED'
       WHEN uji_inventory_revision_superseded(b) OR uji_inventory_revision_superseded(cb) THEN 'SUPERSEDED_SOURCE'
       ELSE 'PINNED_UJI_REVISIONS' END AS source_revision_status`;

interface RunRow {
  id: string;
  stock_snapshot_id: string;
  count_session_id: string;
  stock_batch_id: string;
  count_batch_id: string;
  rule_version: string;
  commit_order: string | null;
  created_at_exact: string;
  warehouse_id: string;
  mode: 'UJI';
  pair_context: Record<string, unknown> | null;
  pair_fingerprint: string | null;
  result_summary: ReconciliationSummary | null;
  cutoff_id: string | null;
  cutoff_date: string | null;
  cutoff_time: string | null;
  source_revision_status: string;
  created_by: string;
}

const ordering = "(rr.commit_order IS NOT NULL), COALESCE(rr.commit_order,0), rr.created_at, rr.id";

export async function listReconciliationRuns(
  pool: Pool, scope: { warehouseId: string; mode: 'UJI' }, filters: { from?: string; to?: string; limit: number;
    cutoff_id?: string; actor_id?: string; run_id?: string; material_code?: string },
  cursor: { order: string | null; time: string; id: string } | null,
) {
  const conditions = ['b.warehouse_id=$1', 'b.mode=$2'];
  const values: unknown[] = [scope.warehouseId, scope.mode];
  for (const [value, column] of [[filters.cutoff_id,'x.id'],[filters.actor_id,'rr.created_by'],[filters.run_id,'rr.id']] as const) {
    if (!value) continue;
    values.push(value);
    conditions.push(`${column}=$${values.length}::uuid`);
  }
  if (filters.material_code) {
    values.push(filters.material_code);
    conditions.push(`EXISTS (SELECT 1 FROM reconciliation_lines line JOIN materials material ON material.id=line.material_id
      AND material.mode=b.mode WHERE line.run_id=rr.id AND material.code=$${values.length})`);
  }
  if (filters.from) {
    values.push(filters.from);
    conditions.push(`rr.created_at >= ($${values.length}::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')`);
  }
  if (filters.to) {
    values.push(filters.to);
    conditions.push(`rr.created_at < (($${values.length}::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')`);
  }
  if (cursor) {
    const parameter = values.length + 1;
    values.push(cursor.order, cursor.time, cursor.id);
    conditions.push(`(${ordering}) < ($${parameter}::bigint IS NOT NULL, COALESCE($${parameter}::bigint,0),
      $${parameter + 1}::timestamptz, $${parameter + 2}::uuid)`);
  }
  values.push(filters.limit + 1);
  return (await pool.query<RunRow & { warehouse_code: string; material_count: number; variance_count: number; review_count: number }>(
    `SELECT ${runProjection}, w.code AS warehouse_code, agg.*
      ${reconciliationScopeJoins}
      JOIN warehouses w ON w.id=b.warehouse_id
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS material_count,
          count(*) FILTER (WHERE status='DISCREPANCY')::int AS variance_count,
          count(*) FILTER (WHERE status NOT IN ('MATCHED','OUTSIDE_COUNT_POPULATION'))::int AS review_count
        FROM reconciliation_lines WHERE run_id=rr.id
      ) agg
      WHERE ${conditions.join(' AND ')}
      ORDER BY (rr.commit_order IS NOT NULL) DESC, COALESCE(rr.commit_order,0) DESC, rr.created_at DESC, rr.id DESC
      LIMIT $${values.length}`, values,
  )).rows;
}

export async function readReconciliationRun(pool: Pool, runId: string, warehouseIds: string[]) {
  const { rows: [run] } = await pool.query<RunRow>(
    `SELECT ${runProjection} ${reconciliationScopeJoins}
     WHERE rr.id=$1 AND b.warehouse_id=ANY($2::uuid[]) AND b.mode='UJI'`, [runId, warehouseIds],
  );
  return run;
}

export async function readReconciliationLines(pool: Pool, run: RunRow, limit: number, after: string | null,
  filter: { material_code?: string; status?: string; uom?: string } = {}) {
  const { rows: [schema] } = await pool.query<{ available: boolean }>("SELECT to_regclass('resolution_cases') IS NOT NULL AS available");
  const cases = schema?.available ? `LEFT JOIN resolution_cases c ON c.reconciliation_line_id=rl.id
      AND c.warehouse_id=$12 AND c.mode=$4 AND c.issue='STOCK_DISCREPANCY'` : '';
  return (await pool.query<{ material_id: string }>(
    `SELECT rl.id::text AS line_id,rl.material_id::text, m.code AS material_code, m.name AS material_name,
            rl.status, rl.reason, rl.variance::text, rl.stock_line_id::text, rl.count_line_id::text,
            sl.system_quantity::text, cl.physical_quantity::text, sl.uom AS stock_uom, cl.uom AS count_uom,
            sr.id::text AS stock_source_row_id, cr.id::text AS count_source_row_id,
            ${schema?.available ? 'c.id::text AS case_id,c.state AS case_state' : 'NULL::text AS case_id,NULL::text AS case_state'}
     FROM reconciliation_lines rl
     JOIN materials m ON m.id=rl.material_id AND m.mode=$4
     LEFT JOIN stock_lines sl ON sl.id=rl.stock_line_id AND sl.snapshot_id=$2 AND sl.material_id=rl.material_id
     LEFT JOIN count_lines cl ON cl.id=rl.count_line_id AND cl.session_id=$3 AND cl.material_id=rl.material_id
     LEFT JOIN staging_rows sr ON sr.id=sl.source_row_id AND sr.batch_id=$5
     LEFT JOIN staging_rows cr ON cr.id=cl.source_row_id AND cr.batch_id=$6
     ${cases}
     WHERE rl.run_id=$1 AND ($7::uuid IS NULL OR rl.material_id>$7)
       AND (rl.stock_line_id IS NULL OR sl.id IS NOT NULL)
       AND (rl.count_line_id IS NULL OR cl.id IS NOT NULL)
       AND ($9::text IS NULL OR m.code=$9) AND ($10::text IS NULL OR rl.status=$10)
       AND ($11::text IS NULL OR sl.uom=$11 OR cl.uom=$11)
     ORDER BY rl.material_id
     LIMIT $8`,
    [run.id, run.stock_snapshot_id, run.count_session_id, run.mode, run.stock_batch_id, run.count_batch_id, after, limit + 1,
      filter.material_code ?? null, filter.status ?? null, filter.uom ?? null, ...(schema?.available ? [run.warehouse_id] : [])],
  )).rows;
}
