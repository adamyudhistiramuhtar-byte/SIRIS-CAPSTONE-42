import type { Pool } from 'pg';
import type {
  CommitmentEvent,
  InboundRecord,
  ReceivingEvent,
  SupplierMetricSource,
} from '../../features/supplier-metrics/index.js';
import type { IVarLineInput } from '../inventory-metrics/i-var.js';
import type { RunSummary } from '../inventory-metrics/latest-run.js';

export interface SupplierSourceResult {
  source: SupplierMetricSource;
  fixture_version: string;
  oracle_version: string;
  source_status: 'DB_DOMAIN';
}

/** Membaca referensi inbound, janji, dan penerimaan dari tabel domain UJI. */
export async function loadSupplierSourceFromDb(pool: Pool, warehouseId: string): Promise<SupplierSourceResult> {
  const inbound = await pool.query<InboundRecord & { final_at: Date | null }>(
    `SELECT ir.source_ref AS inbound_ref, ir.warehouse_id::text, ir.mode,
            s.code AS supplier_code, m.code AS material_code, ir.uom,
            to_char(ir.requested_date,'YYYY-MM-DD') AS requested_date,
            ir.expected_quantity::text AS expected_quantity,
            CASE WHEN closing.id IS NULL THEN 'OPEN' ELSE 'FINAL' END AS status,
            to_char(closing.received_at AT TIME ZONE 'Asia/Jakarta','YYYY-MM-DD') AS final_arrival_date,
            closing.received_at AS final_at,
            ir.source_ref AS source_reference
     FROM inbound_references ir
     JOIN suppliers s ON s.id=ir.supplier_id
     JOIN materials m ON m.id=ir.material_id
     LEFT JOIN LATERAL (
       SELECT re.id, re.received_at FROM receiving_events re
       WHERE re.inbound_id=ir.id AND re.is_closing
       ORDER BY re.received_at DESC LIMIT 1
     ) closing ON TRUE
     WHERE ir.warehouse_id=$1 AND ir.mode='UJI'
     ORDER BY ir.requested_date, ir.source_ref`,
    [warehouseId],
  );
  const commitments = await pool.query<CommitmentEvent & { event_at: Date }>(
    `SELECT ir.source_ref AS inbound_ref, ce.event_ref, ce.event_type,
            to_char(ce.promised_date,'YYYY-MM-DD') AS promised_date,
            ce.event_at, ir.source_ref AS source_reference
     FROM commitment_events ce JOIN inbound_references ir ON ir.id=ce.inbound_id
     WHERE ir.warehouse_id=$1 AND ir.mode='UJI'
     ORDER BY ce.event_at, ce.event_ref`,
    [warehouseId],
  );
  const receipts = await pool.query<ReceivingEvent & { received_at: Date }>(
    `SELECT ir.source_ref AS inbound_ref, re.event_ref, re.received_quantity::text,
            re.uom, re.received_at, re.is_closing, re.closing_reference,
            ir.source_ref AS source_reference
     FROM receiving_events re JOIN inbound_references ir ON ir.id=re.inbound_id
     WHERE ir.warehouse_id=$1 AND ir.mode='UJI'
     ORDER BY re.received_at, re.event_ref`,
    [warehouseId],
  );
  return {
    source: {
      data_status: 'UJI',
      inbound: inbound.rows.map((row) => ({
        ...row,
        release_date: null,
        final_completion_at: row.final_at ? row.final_at.toISOString() : null,
      })),
      commitments: commitments.rows.map((row) => ({
        ...row,
        event_at: row.event_at.toISOString(),
      })),
      receipts: receipts.rows.map((row) => ({
        ...row,
        received_at: row.received_at.toISOString(),
      })),
    },
    fixture_version: 'domain-postgres-0.1',
    oracle_version: 'uji-engine/proposed-0.1',
    source_status: 'DB_DOMAIN',
  };
}

/** Membaca run rekonsiliasi tersimpan dari tabel domain UJI, termasuk state dan commit order. */
export async function loadRunSummariesFromDb(pool: Pool, warehouseId: string): Promise<{ runs: RunSummary[]; source_status: 'DB_DOMAIN' }> {
  const runs = await pool.query<{
    run_id: string;
    warehouse_id: string;
    mode: 'ACTUAL' | 'UJI';
    cutoff_id: string;
    rule_version: string;
    state: string;
    commit_order: string | null;
  }>(
    `SELECT r.id::text AS run_id,
            sb.warehouse_id::text AS warehouse_id,
            sb.mode,
            cs.cutoff_id::text AS cutoff_id,
            r.rule_version,
            CASE WHEN sb.status='COMMITTED' AND cb.status='COMMITTED' THEN 'COMMITTED' ELSE 'PENDING' END AS state,
            r.commit_order::text AS commit_order
     FROM reconciliation_runs r
     JOIN stock_snapshots s ON s.id=r.stock_snapshot_id
     JOIN count_sessions cs ON cs.id=r.count_session_id
     JOIN import_batches sb ON sb.id=s.batch_id
     JOIN import_batches cb ON cb.id=cs.batch_id
     WHERE sb.warehouse_id=$1 AND sb.mode='UJI'
     ORDER BY r.created_at, r.id`,
    [warehouseId],
  );
  const summaries: RunSummary[] = runs.rows.map((row) => ({
    run_id: row.run_id,
    warehouse_id: row.warehouse_id,
    mode: row.mode,
    cutoff_id: row.cutoff_id,
    rule_version: row.rule_version,
    state: row.state as RunSummary['state'],
    commit_order: row.commit_order === null ? null : BigInt(row.commit_order),
  }));
  return { runs: summaries, source_status: 'DB_DOMAIN' };
}

/** Membaca lines rekonsiliasi run dari tabel domain UJI. */
export async function readRunLinesFromDb(pool: Pool, runId: string): Promise<readonly IVarLineInput[]> {
  const lines = await pool.query<IVarLineInput>(
    `SELECT m.code AS material_id, rl.status, rl.variance::text,
            sl.system_quantity::text, cl.physical_quantity::text
     FROM reconciliation_lines rl
     JOIN materials m ON m.id=rl.material_id
     LEFT JOIN stock_lines sl ON sl.id=rl.stock_line_id
     LEFT JOIN count_lines cl ON cl.id=rl.count_line_id
     WHERE rl.run_id=$1 ORDER BY m.code`,
    [runId],
  );
  return lines.rows;
}

export interface EnrichedRunLine {
  material_id: string;
  material_code: string;
  material_name: string | null;
  status: string;
  variance: string | null;
  system_quantity: string | null;
  physical_quantity: string | null;
  uom: string | null;
}

/** Membaca lines rekonsiliasi beserta identitas material dan kuantitas untuk DTO UI UC-14. */
export async function readEnrichedRunLinesFromDb(pool: Pool, runId: string): Promise<EnrichedRunLine[]> {
  const lines = await pool.query<EnrichedRunLine>(
    `SELECT rl.material_id::text AS material_id,
            m.code AS material_code, m.name AS material_name,
            rl.status, rl.variance::text AS variance,
            sl.system_quantity::text AS system_quantity,
            cl.physical_quantity::text AS physical_quantity,
            COALESCE(sl.uom, cl.uom) AS uom
     FROM reconciliation_lines rl
     JOIN materials m ON m.id=rl.material_id
     LEFT JOIN stock_lines sl ON sl.id=rl.stock_line_id
     LEFT JOIN count_lines cl ON cl.id=rl.count_line_id
     WHERE rl.run_id=$1 ORDER BY m.code`,
    [runId],
  );
  return lines.rows;
}

/** Daftar cutoff_id yang memiliki run pada scope gudang/mode/rule_version. */
export async function resolveCutoffIdsFromDb(
  pool: Pool,
  warehouseId: string,
  mode: 'ACTUAL' | 'UJI',
  ruleVersion: string,
): Promise<string[]> {
  const rows = await pool.query<{ cutoff_id: string }>(
    `SELECT DISTINCT cs.cutoff_id::text AS cutoff_id
     FROM reconciliation_runs r
     JOIN stock_snapshots s ON s.id=r.stock_snapshot_id
     JOIN import_batches sb ON sb.id=s.batch_id
     JOIN count_sessions cs ON cs.id=r.count_session_id
     JOIN import_batches cb ON cb.id=cs.batch_id
     WHERE sb.warehouse_id=$1 AND sb.mode=$2 AND r.rule_version=$3
       AND sb.status='COMMITTED' AND cb.status='COMMITTED'
     ORDER BY cs.cutoff_id::text`,
    [warehouseId, mode, ruleVersion],
  );
  return rows.rows.map((row) => row.cutoff_id);
}

export interface RunHistoryRow {
  run_id: string;
  created_at: string;
  cutoff_id: string;
  rule_version: string;
  state: string;
  commit_order: string | null;
  valid_pairs: number;
}

/** Riwayat run rekonsiliasi untuk UI UC-14 (run history). */
export async function loadMetricsRunHistoryFromDb(
  pool: Pool,
  warehouseId: string,
  mode: 'ACTUAL' | 'UJI',
  ruleVersion: string,
  cutoffIds: readonly string[],
): Promise<RunHistoryRow[]> {
  if (cutoffIds.length === 0) return [];
  const rows = await pool.query<RunHistoryRow>(
    `SELECT r.id::text AS run_id, r.created_at,
            cs.cutoff_id::text AS cutoff_id, r.rule_version,
            CASE WHEN sb.status='COMMITTED' AND cb.status='COMMITTED' THEN 'COMMITTED' ELSE 'PENDING' END AS state,
            r.commit_order::text AS commit_order,
            (SELECT count(*)::int FROM reconciliation_lines rl
              WHERE rl.run_id=r.id AND rl.status IN ('MATCHED','DISCREPANCY')) AS valid_pairs
     FROM reconciliation_runs r
     JOIN stock_snapshots s ON s.id=r.stock_snapshot_id
     JOIN import_batches sb ON sb.id=s.batch_id
     JOIN count_sessions cs ON cs.id=r.count_session_id
     JOIN import_batches cb ON cb.id=cs.batch_id
     WHERE sb.warehouse_id=$1 AND sb.mode=$2 AND r.rule_version=$3
       AND cs.cutoff_id = ANY($4::uuid[])
     ORDER BY r.created_at DESC, r.id DESC`,
    [warehouseId, mode, ruleVersion, cutoffIds],
  );
  return rows.rows.map((row) => ({
    ...row,
    created_at: new Date(row.created_at).toISOString(),
  }));
}

export interface CutoffInfo {
  cutoff_id: string;
  cutoff_date: string;
  cutoff_time: string;
}

/** Label tanggal acuan (cutoff) untuk ditampilkan di UI UC-14. */
export async function loadCutoffInfoFromDb(pool: Pool, cutoffIds: readonly string[]): Promise<CutoffInfo[]> {
  if (cutoffIds.length === 0) return [];
  const rows = await pool.query<CutoffInfo>(
    `SELECT id::text AS cutoff_id,
            to_char(cutoff_date,'YYYY-MM-DD') AS cutoff_date,
            to_char(cutoff_time,'HH24:MI:SS') AS cutoff_time
     FROM cutoff_contexts
     WHERE id = ANY($1::uuid[])
     ORDER BY cutoff_date, cutoff_time`,
    [cutoffIds],
  );
  return rows.rows;
}
