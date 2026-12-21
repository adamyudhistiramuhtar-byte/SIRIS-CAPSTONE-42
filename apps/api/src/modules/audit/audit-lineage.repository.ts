import type { PoolClient } from 'pg';
import { BadRequestError, NotFoundError } from '../../errors/app-error.js';
import { normalizedRowShapes } from '../import-validation/normalized-row-schemas.js';
import type { ImportKind } from '../imports/staging-contract.js';
import { evidenceScopeJoins } from '../evidence/evidence.repository.js';

const runScope = `
    FROM reconciliation_runs r
    JOIN stock_snapshots ss ON ss.id=r.stock_snapshot_id
    JOIN import_batches sb ON sb.id=ss.batch_id
    JOIN count_sessions cs ON cs.id=r.count_session_id
    JOIN import_batches cb ON cb.id=cs.batch_id
`;
const scopedRun = `sb.warehouse_id=$1 AND cb.warehouse_id=$1 AND sb.mode='UJI' AND cb.mode='UJI'
  AND sb.kind='STOCK' AND cb.kind='COUNT' AND ss.cutoff_id=sb.cutoff_id AND cs.cutoff_id=cb.cutoff_id AND ss.cutoff_id=cs.cutoff_id`;
const runFields = `r.id::text AS run_id,sb.id::text AS stock_batch_id,cb.id::text AS count_batch_id,
  r.rule_version,r.pair_fingerprint,ss.cutoff_id::text AS cutoff_id,
  r.pair_context->'stock_basis'->>'revision' AS stock_revision,r.pair_context->'count_basis'->>'revision' AS count_revision,
  CASE WHEN r.pair_fingerprint IS NULL THEN 'LEGACY_UNVERIFIED'
       WHEN uji_inventory_revision_superseded(sb) OR uji_inventory_revision_superseded(cb) THEN 'SUPERSEDED_SOURCE'
       ELSE 'PINNED_UJI_REVISIONS' END AS source_revision_status`;

export interface LineageFilter {
  warehouseId: string;
  batchId?: string;
  runId?: string;
  evidenceId?: string;
  afterRow?: string;
  limit: number;
}

export async function readLineage(db: PoolClient, filter: LineageFilter) {
  if (filter.runId) {
    const { rows: [run] } = await db.query(
      `SELECT ${runFields} ${runScope} WHERE ${scopedRun} AND r.id=$2`,
      [filter.warehouseId, filter.runId],
    );
    if (!run) throw new NotFoundError('Run tidak ditemukan pada scope audit.');
    const { rows } = await db.query(
      `SELECT rl.id::text AS row_id,rl.material_id::text,rl.status,rl.reason,rl.variance::text,
              sl.id::text AS stock_line_id,cl.id::text AS count_line_id,
              sr.id::text AS stock_source_row_id,cr.id::text AS count_source_row_id
       ${runScope} JOIN reconciliation_lines rl ON rl.run_id=r.id
       LEFT JOIN stock_lines sl ON sl.id=rl.stock_line_id AND sl.snapshot_id=ss.id AND sl.material_id=rl.material_id
       LEFT JOIN count_lines cl ON cl.id=rl.count_line_id AND cl.session_id=cs.id AND cl.material_id=rl.material_id
       LEFT JOIN staging_rows sr ON sr.id=sl.source_row_id AND sr.batch_id=sb.id
       LEFT JOIN staging_rows cr ON cr.id=cl.source_row_id AND cr.batch_id=cb.id
       WHERE ${scopedRun} AND r.id=$2 AND ($3::uuid IS NULL OR rl.id>$3)
       ORDER BY rl.id LIMIT $4`, [filter.warehouseId, filter.runId, filter.afterRow ?? null, filter.limit + 1],
    );
    const { rows: evidence } = await db.query(
      `SELECT e.id::text AS evidence_id,e.stock_line_id::text,e.storage_state AS status
       FROM reconciliation_runs r JOIN reconciliation_lines rl ON rl.run_id=r.id
       JOIN evidence e ON e.stock_line_id=rl.stock_line_id ${evidenceScopeJoins}
       WHERE r.id=$1 AND b.warehouse_id=$2 AND b.mode='UJI' AND l.snapshot_id=r.stock_snapshot_id
       ORDER BY e.id LIMIT 51`, [filter.runId, filter.warehouseId],
    );
    return { run, rows, evidence: evidence.slice(0, 50), evidence_has_more: evidence.length > 50 };
  }

  if (filter.evidenceId) {
    const { rows: [evidence] } = await db.query(
      `SELECT e.id::text AS evidence_id,l.id::text AS stock_line_id,b.id::text AS stock_batch_id,
              sr.id::text AS source_row_id,e.file_hash,e.storage_state AS status,e.created_by::text,e.created_at,e.verified_at
       FROM evidence e ${evidenceScopeJoins} LEFT JOIN staging_rows sr ON sr.id=l.source_row_id AND sr.batch_id=b.id
       WHERE e.id=$2 AND b.warehouse_id=$1 AND b.mode='UJI'`, [filter.warehouseId, filter.evidenceId],
    );
    if (!evidence) throw new NotFoundError('Evidence tidak ditemukan pada scope audit.');
    const { rows: runs } = await db.query(
      `SELECT ${runFields} ${runScope} JOIN reconciliation_lines rl ON rl.run_id=r.id AND rl.stock_line_id=$2
       WHERE ${scopedRun} AND ss.batch_id=$3 ORDER BY r.id LIMIT 51`,
      [filter.warehouseId, evidence.stock_line_id, evidence.stock_batch_id],
    );
    return { evidence, rows: [], runs: runs.slice(0, 50), runs_has_more: runs.length > 50 };
  }

  const { rows: [batch] } = await db.query<{
    batch_id: string; kind: ImportKind; status: string; warehouse_id: string; mode: string; source_hash: string | null;
    source_adapter_version: string | null; contract_version: string | null; source_reference: string | null;
    preview_fingerprint: string | null; created_by: string | null;
  }>(
    `SELECT id::text AS batch_id,kind,warehouse_id::text,mode,status,source_hash,source_adapter_version,contract_version,
            source_reference,preview_fingerprint,created_by::text
     FROM import_batches WHERE id=$2 AND warehouse_id=$1 AND mode='UJI'`, [filter.warehouseId, filter.batchId],
  );
  if (!batch) throw new BadRequestError('Batch tidak ditemukan pada scope gudang.', 'INVALID_BATCH_ID');
  const { rows: sourceRows } = await db.query<{
    row_id: string; row_number: number; component: string | null; normalized_payload: unknown;
    domain_type: string | null; domain_id: string | null; inbound_id: string | null;
    event_ref: string | null; supersedes_id: string | null; is_closing: boolean | null;
  }>(
    `WITH page AS (
       SELECT id,row_number,component,normalized_payload FROM staging_rows
       WHERE batch_id=$2 AND ($3::uuid IS NULL OR id>$3) ORDER BY id LIMIT $4
     )
     SELECT p.id::text AS row_id,p.row_number,p.component,p.normalized_payload,
            d.domain_type,d.domain_id,d.inbound_id,d.event_ref,d.supersedes_id,d.is_closing
     FROM page p LEFT JOIN LATERAL (
       SELECT 'EXPECTED' AS domain_type,ir.id::text AS domain_id,ir.id::text AS inbound_id,ir.source_ref AS event_ref,
              NULL::text AS supersedes_id,NULL::boolean AS is_closing
       FROM inbound_references ir WHERE ir.source_row_id=p.id AND ir.warehouse_id=$1 AND ir.mode='UJI' AND $5='EXPECTED'
       UNION ALL
       SELECT 'COMMITMENT',ce.id::text,ir.id::text,ce.event_ref,NULL,NULL
       FROM commitment_events ce JOIN inbound_references ir ON ir.id=ce.inbound_id
       WHERE ce.source_row_id=p.id AND ir.warehouse_id=$1 AND ir.mode='UJI' AND $5='COMMITMENT'
       UNION ALL
       SELECT 'RECEIVING',re.id::text,ir.id::text,re.event_ref,target.id::text,re.is_closing
       FROM receiving_events re JOIN inbound_references ir ON ir.id=re.inbound_id
       LEFT JOIN receiving_events target ON target.id=re.supersedes_receiving_id AND target.inbound_id=ir.id
       WHERE re.source_row_id=p.id AND ir.warehouse_id=$1 AND ir.mode='UJI' AND $5='RECEIVING'
       UNION ALL
       SELECT 'STOCK',sl.id::text,NULL,NULL,NULL,NULL FROM stock_lines sl JOIN stock_snapshots s ON s.id=sl.snapshot_id
       WHERE sl.source_row_id=p.id AND s.batch_id=$2 AND $5='STOCK'
       UNION ALL
       SELECT 'COUNT',cl.id::text,NULL,NULL,NULL,NULL FROM count_lines cl JOIN count_sessions cs ON cs.id=cl.session_id
       WHERE cl.source_row_id=p.id AND cs.batch_id=$2 AND $5='COUNT'
       ORDER BY domain_id LIMIT 2
     ) d ON true ORDER BY p.id,d.domain_id`,
    [filter.warehouseId, filter.batchId, filter.afterRow ?? null, filter.limit + 1, batch.kind],
  );
  const grouped = new Map<string, { row_id: string; row_number: number; component: string | null;
    normalized: unknown; domain_records: unknown[]; association_status: string }>();
  for (const row of sourceRows) {
    let item = grouped.get(row.row_id);
    if (!item) {
      const parsed = normalizedRowShapes[batch.kind].safeParse(row.normalized_payload);
      item = { row_id: row.row_id, row_number: row.row_number, component: row.component,
        normalized: parsed.success ? parsed.data : null, domain_records: [], association_status: 'UNKNOWN' };
      grouped.set(row.row_id, item);
    }
    if (row.domain_id) {
      item.domain_records.push({ type: row.domain_type, id: row.domain_id, inbound_id: row.inbound_id,
        event_ref: row.event_ref, supersedes_id: row.supersedes_id, is_closing: row.is_closing });
      item.association_status = item.domain_records.length === 1 ? 'LINKED' : 'AMBIGUOUS_ASSOCIATION';
    }
  }
  const { rows: runs } = await db.query(
    `SELECT ${runFields} ${runScope} WHERE ${scopedRun} AND (sb.id=$2 OR cb.id=$2) ORDER BY r.id LIMIT 51`,
    [filter.warehouseId, filter.batchId],
  );
  const { rows: evidence } = await db.query(
    `SELECT e.id::text AS evidence_id,e.stock_line_id::text,e.storage_state AS status
     FROM evidence e ${evidenceScopeJoins} WHERE b.id=$2 AND b.warehouse_id=$1 AND b.mode='UJI' ORDER BY e.id LIMIT 51`,
    [filter.warehouseId, filter.batchId],
  );
  return { batch, rows: [...grouped.values()], runs: runs.slice(0, 50), runs_has_more: runs.length > 50,
    evidence: evidence.slice(0, 50), evidence_has_more: evidence.length > 50,
    source_provenance: batch.source_hash ? 'RECORDED' : 'UNKNOWN' };
}
