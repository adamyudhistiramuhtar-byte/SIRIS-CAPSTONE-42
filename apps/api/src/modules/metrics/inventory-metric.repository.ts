import type { Pool } from 'pg';
import { BadRequestError } from '../../errors/app-error.js';
import { withTransaction } from '../../shared/db/transaction.js';
import type { ReconciliationSummary } from '../reconciliation/reconciliation-engine.js';
import {
  resolveReconciliationCutoffs, type ReconciliationCutoff, type ResolvedPair, type UnavailablePair,
} from '../reconciliation/reconciliation-pair.repository.js';
import type { EvaluationPeriod } from './supplier-evaluation.js';

export const MAX_METRIC_CUTOFFS = 100;

interface InventoryFilter {
  warehouseId: string;
  period: EvaluationPeriod;
  ruleVersion: string;
  cutoffIds?: readonly string[];
  search?: string;
  status?: 'MATCHED' | 'DISCREPANCY';
  limit: number;
  offset: number;
}

export interface MetricRun {
  run_id: string;
  cutoff_id: string;
  rule_version: string;
  created_at: string;
  commit_order: string;
  result_summary: ReconciliationSummary;
  planned_count: number | null;
  observed_row_count: number;
  counted_count: number;
  uncounted_count: number;
}

export interface MetricLine {
  material_id: string;
  run_id: string;
  cutoff_id: string;
  i_var: string | null;
  status: string;
  reason: string | null;
}

interface MetricHistoryRow {
  run_id: string;
  cutoff_id: string;
  selected_for_metrics: boolean;
}

export interface InventoryEvaluationInput {
  cutoffs: ReconciliationCutoff[];
  selection: Array<{ cutoff_id: string; status: 'OK' | 'NO_COMMITTED_RUN' | 'RULE_VERSION_UNAVAILABLE' | UnavailablePair['code'];
    pair?: ResolvedPair; run?: MetricRun }>;
  longitudinal: Array<{ material_id: string; uom: string; compared_cutoffs: string[]; discrepancy_cutoffs: string[] }>;
  details: { variance_items: MetricLine[]; excluded_items: MetricLine[]; total: number; excluded_total: number };
  runHistory: MetricHistoryRow[];
  historyTotal: number;
}

export async function readInventoryEvaluation(pool: Pool, filter: InventoryFilter): Promise<InventoryEvaluationInput> {
  return withTransaction(pool, 'REPEATABLE READ READ ONLY', async (client) => {
    const cutoffPage = await client.query<ReconciliationCutoff>(
      `SELECT id::text AS cutoff_id, cutoff_date::text, cutoff_time::text, status AS cutoff_status
       FROM cutoff_contexts WHERE warehouse_id=$1 AND mode='UJI'
         AND ($2::uuid[] IS NULL OR id=ANY($2))
         AND ($3::date IS NULL OR cutoff_date >= $3) AND cutoff_date <= $4::date
       ORDER BY cutoff_date DESC,id LIMIT $5`,
      [filter.warehouseId, filter.cutoffIds ?? null, filter.period.from ?? null,
        filter.period.to ?? filter.period.asOf, MAX_METRIC_CUTOFFS + 1],
    );
    const cutoffs = cutoffPage.rows;
    if (cutoffs.length > MAX_METRIC_CUTOFFS) {
      throw new BadRequestError('Pilih periode atau cutoff yang mencakup paling banyak 100 cutoff.', 'METRIC_SCOPE_TOO_WIDE');
    }
    const candidates = await resolveReconciliationCutoffs(client, filter.warehouseId, cutoffs);
    const desired = candidates.flatMap(({ result }) => result.ok && result.context.rules_version === filter.ruleVersion
      ? [{ cutoff_id: result.context.cutoff_id, stock_id: result.context.stock_snapshot_id,
        count_id: result.context.count_session_id, fingerprint: result.pair_fingerprint }]
      : []);
    const { rows: runs } = await client.query<MetricRun>(
      `SELECT rr.id::text AS run_id, selected.cutoff_id::text, rr.rule_version, rr.created_at::text,
              rr.commit_order::text, rr.result_summary,
              cardinality(cs.planned_material_ids) AS planned_count, observation.*
       FROM jsonb_to_recordset($1::jsonb) AS selected(cutoff_id uuid, stock_id uuid, count_id uuid, fingerprint text)
       JOIN reconciliation_runs rr ON rr.stock_snapshot_id=selected.stock_id AND rr.count_session_id=selected.count_id
           AND rr.pair_fingerprint=selected.fingerprint AND rr.rule_version=$2
       JOIN count_sessions cs ON cs.id=selected.count_id AND cs.cutoff_id=selected.cutoff_id
       JOIN import_batches cb ON cb.id=cs.batch_id AND cb.warehouse_id=$3 AND cb.mode='UJI' AND cb.kind='COUNT'
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS observed_row_count, count(*) FILTER (WHERE cl.is_counted)::int AS counted_count,
                count(*) FILTER (WHERE NOT cl.is_counted)::int AS uncounted_count
         FROM count_lines cl WHERE cl.session_id=cs.id AND
           (cs.planned_material_ids IS NULL OR cl.material_id=ANY(cs.planned_material_ids))
       ) observation`, [JSON.stringify(desired), filter.ruleVersion, filter.warehouseId],
    );
    const byCutoff = new Map(runs.map((run) => [run.cutoff_id, run]));
    const selection = candidates.map(({ cutoff, result }): InventoryEvaluationInput['selection'][number] => {
      const cutoff_id = cutoff.cutoff_id;
      if (!result.ok) return { cutoff_id, status: result.code };
      if (result.context.rules_version !== filter.ruleVersion) return { cutoff_id, status: 'RULE_VERSION_UNAVAILABLE' };
      const run = byCutoff.get(cutoff_id);
      return run ? { cutoff_id, status: 'OK', pair: result, run } : { cutoff_id, status: 'NO_COMMITTED_RUN', pair: result };
    });
    const selectedIds = runs.map(({ run_id }) => run_id);
    await client.query(
      `DECLARE inventory_repeat_input NO SCROLL CURSOR FOR SELECT l.material_id::text, sl.uom,
              array_agg(DISTINCT ss.cutoff_id::text ORDER BY ss.cutoff_id::text) AS compared_cutoffs,
              COALESCE(array_agg(DISTINCT ss.cutoff_id::text ORDER BY ss.cutoff_id::text)
                FILTER (WHERE l.status='DISCREPANCY'), ARRAY[]::text[]) AS discrepancy_cutoffs
       FROM reconciliation_runs r JOIN stock_snapshots ss ON ss.id=r.stock_snapshot_id
       JOIN import_batches b ON b.id=ss.batch_id AND b.warehouse_id=$2 AND b.mode='UJI'
       JOIN reconciliation_lines l ON l.run_id=r.id AND l.variance IS NOT NULL
       JOIN stock_lines sl ON sl.id=l.stock_line_id AND sl.snapshot_id=ss.id AND sl.material_id=l.material_id
       WHERE r.id=ANY($1::uuid[])
       GROUP BY l.material_id,sl.uom,r.pair_context->'stock_basis'->>'type',
         r.pair_context->'stock_basis'->>'scenario_ref',r.pair_context->'stock_basis'->>'population_ref'
       HAVING count(DISTINCT ss.cutoff_id)>=2`, [selectedIds, filter.warehouseId],
    );
    const longitudinal: InventoryEvaluationInput['longitudinal'] = [];
    for (;;) {
      const { rows } = await client.query<InventoryEvaluationInput['longitudinal'][number]>('FETCH FORWARD 500 FROM inventory_repeat_input');
      longitudinal.push(...rows);
      if (rows.length < 500) break;
    }
    await client.query('CLOSE inventory_repeat_input');
    const { rows: [details] } = await client.query<InventoryEvaluationInput['details']>(
      `WITH scoped AS (
        SELECT l.material_id::text, m.code AS material_code, m.name AS material_name,
               ss.cutoff_id::text, r.id::text AS run_id, l.id::text AS reconciliation_line_id, l.stock_line_id::text, l.count_line_id::text, sl.system_quantity::text, cl.physical_quantity::text,
               l.variance::text AS i_var, COALESCE(sl.uom,cl.uom) AS uom, l.status, l.reason
        FROM reconciliation_runs r JOIN stock_snapshots ss ON ss.id=r.stock_snapshot_id
        JOIN import_batches b ON b.id=ss.batch_id AND b.warehouse_id=$2 AND b.mode='UJI'
        JOIN count_sessions cs ON cs.id=r.count_session_id
        JOIN import_batches cb ON cb.id=cs.batch_id AND cb.warehouse_id=b.warehouse_id AND cb.mode=b.mode
        JOIN reconciliation_lines l ON l.run_id=r.id JOIN materials m ON m.id=l.material_id AND m.mode=b.mode
        LEFT JOIN stock_lines sl ON sl.id=l.stock_line_id AND sl.snapshot_id=ss.id AND sl.material_id=l.material_id
        LEFT JOIN count_lines cl ON cl.id=l.count_line_id AND cl.session_id=cs.id AND cl.material_id=l.material_id
        WHERE r.id=ANY($1::uuid[])
      ), valid AS (
        SELECT * FROM scoped WHERE i_var IS NOT NULL AND ($4::text IS NULL OR status=$4)
          AND ($3::text IS NULL OR strpos(lower(material_code),$3)>0 OR strpos(lower(material_name),$3)>0)
      ), page_valid AS (
        SELECT * FROM valid ORDER BY cutoff_id,material_code,material_id LIMIT $5 OFFSET $6
      ), page_excluded AS (
        SELECT * FROM scoped WHERE i_var IS NULL ORDER BY cutoff_id,material_code,material_id LIMIT $5 OFFSET $6
      )
      SELECT COALESCE((SELECT jsonb_agg(p ORDER BY cutoff_id,material_code,material_id) FROM page_valid p),'[]') AS variance_items,
        COALESCE((SELECT jsonb_agg(p ORDER BY cutoff_id,material_code,material_id) FROM page_excluded p),'[]') AS excluded_items,
        (SELECT count(*)::int FROM valid) AS total, (SELECT count(*)::int FROM scoped WHERE i_var IS NULL) AS excluded_total`,
      [selectedIds, filter.warehouseId, filter.search ?? null, filter.status ?? null, filter.limit, filter.offset],
    );
    const { rows: history } = await client.query<{ total: number; run_id: string; cutoff_id: string }>(
      `SELECT r.id::text AS run_id, ss.cutoff_id::text, r.rule_version, r.commit_order::text, r.created_at,
              'COMMITTED' AS state, (r.result_summary->>'comparable_material_count')::int AS valid_pairs, count(*) OVER()::int AS total
       FROM reconciliation_runs r JOIN stock_snapshots ss ON ss.id=r.stock_snapshot_id
       JOIN import_batches b ON b.id=ss.batch_id AND b.warehouse_id=$1 AND b.mode='UJI' AND b.status='COMMITTED'
       JOIN count_sessions cs ON cs.id=r.count_session_id AND cs.cutoff_id=ss.cutoff_id
       JOIN import_batches cb ON cb.id=cs.batch_id AND cb.warehouse_id=b.warehouse_id AND cb.mode=b.mode AND cb.status='COMMITTED'
       WHERE ss.cutoff_id=ANY($2::uuid[]) AND r.rule_version=$3
       ORDER BY r.commit_order DESC NULLS LAST,r.created_at DESC,r.id DESC LIMIT 200`,
      [filter.warehouseId, cutoffs.map((cutoff) => cutoff.cutoff_id), filter.ruleVersion],
    );
    const selectedSet = new Set(selectedIds);
    return { cutoffs, selection, longitudinal, details,
      runHistory: history.map(({ total: _total, ...run }) => ({ ...run, selected_for_metrics: selectedSet.has(run.run_id) })),
      historyTotal: history[0]?.total ?? 0 };
  });
}
