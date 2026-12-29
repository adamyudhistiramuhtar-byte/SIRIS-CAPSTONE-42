import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { jakartaBusinessDate } from '../../shared/business-time.js';
import { stableJson } from '../import-validation/fingerprint.js';
import { readInventoryBasis, type InventoryBasis } from '../inventory/inventory-basis.js';
import {
  RECONCILIATION_RULE_VERSION, UJI_VARIANCE_TOLERANCE, reconcile, type CountLineInput, type StockLineInput,
} from './reconciliation-engine.js';

export interface ReconciliationPairIds {
  stock_snapshot_id: string;
  count_session_id: string;
}

interface Candidate {
  id: string;
  batch_id: string;
  cutoff_id: string;
  kind: 'STOCK' | 'COUNT';
  created_by: string;
  source_hash: string | null;
  content_hash: string | null;
  metadata: unknown;
  planned_material_ids: string[] | null;
  ambiguous_grain: boolean;
  unscoped_lineage: boolean;
  superseded: boolean;
}

export interface ReconciliationCutoff {
  cutoff_id: string;
  cutoff_date: string;
  cutoff_time: string;
  cutoff_status: string;
}

interface PairContext extends ReconciliationPairIds, ReconciliationCutoff {
  warehouse_id: string;
  mode: 'UJI';
  stock_batch_id: string;
  count_batch_id: string;
  stock_basis: InventoryBasis;
  count_basis: InventoryBasis;
  stock_source_hash: string | null;
  count_source_hash: string | null;
  stock_content_hash: string | null;
  count_content_hash: string | null;
  rules_version: string;
  tolerance_quantity: typeof UJI_VARIANCE_TOLERANCE;
  population_status: 'DECLARED' | 'UNKNOWN';
}

export interface ResolvedPair {
  ok: true;
  context: PairContext;
  pair_fingerprint: string;
  planned_material_ids: string[] | null;
  can_commit: boolean;
  fallback: boolean;
  latest_cutoff_date: string | null;
  latest_cutoff_status: 'COMPLETE' | 'INCOMPLETE' | 'INELIGIBLE_BASIS' | 'AMBIGUOUS_PAIR';
}

export interface UnavailablePair {
  ok: false;
  code: 'PAIR_NOT_FOUND' | 'NO_COMPLETE_PAIR' | 'CUTOFF_MISMATCH' | 'INELIGIBLE_BASIS' | 'AMBIGUOUS_PAIR' | 'AMBIGUOUS_GRAIN';
  latest_cutoff_date?: string | null;
  latest_cutoff_status?: ResolvedPair['latest_cutoff_status'];
}

function basisKey(basis: InventoryBasis, cutoffId: string, stockRevision: string) {
  return stableJson([cutoffId, basis.type, basis.scenario_ref, basis.population_ref, basis.effective_at, stockRevision]);
}

function eligibleBasis(source: Candidate, cutoff: ReconciliationCutoff) {
  const basis = readInventoryBasis(source.metadata, source.kind);
  return basis && !source.unscoped_lineage && cutoff.cutoff_status === 'SIMULATED' &&
    jakartaBusinessDate(new Date(basis.effective_at)) === cutoff.cutoff_date ? basis : null;
}

function assertPairEligible(stock: Candidate, count: Candidate, cutoff: ReconciliationCutoff): UnavailablePair | null {
  if (stock.cutoff_id !== count.cutoff_id || cutoff.cutoff_id !== stock.cutoff_id) return { ok: false, code: 'CUTOFF_MISMATCH' };
  if (stock.ambiguous_grain || count.ambiguous_grain) return { ok: false, code: 'AMBIGUOUS_GRAIN' };
  const stockBasis = eligibleBasis(stock, cutoff);
  const countBasis = eligibleBasis(count, cutoff);
  if (!stockBasis || !countBasis || basisKey(stockBasis, stock.cutoff_id, stockBasis.revision) !==
      basisKey(countBasis, count.cutoff_id, countBasis.stock_revision!)) {
    return { ok: false, code: 'INELIGIBLE_BASIS' };
  }
  return null;
}

async function readSources(client: PoolClient, warehouseId: string, cutoffIds?: readonly string[], pair?: ReconciliationPairIds) {
  return (await client.query<Candidate>(
    `SELECT s.id::text, b.id::text AS batch_id, s.cutoff_id::text, b.kind, b.created_by::text,
            b.source_hash, b.inventory_content_hash AS content_hash, b.metadata, NULL::uuid[] AS planned_material_ids,
            EXISTS (SELECT 1 FROM stock_lines l WHERE l.snapshot_id=s.id GROUP BY l.material_id HAVING count(*)>1) AS ambiguous_grain,
            EXISTS (SELECT 1 FROM stock_lines l
              LEFT JOIN staging_rows r ON r.id=l.source_row_id AND r.batch_id=b.id
              LEFT JOIN materials m ON m.id=l.material_id AND m.mode=b.mode
              WHERE l.snapshot_id=s.id AND (r.id IS NULL OR m.id IS NULL)) AS unscoped_lineage,
            uji_inventory_revision_superseded(b) AS superseded
     FROM stock_snapshots s JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id
     WHERE b.warehouse_id=$1 AND b.mode='UJI' AND b.kind='STOCK' AND b.status='COMMITTED'
       AND ($2::uuid[] IS NULL OR s.cutoff_id=ANY($2)) AND ($3::uuid IS NULL OR s.id=$3)
     UNION ALL
     SELECT s.id::text, b.id::text AS batch_id, s.cutoff_id::text, b.kind, b.created_by::text,
            b.source_hash, b.inventory_content_hash AS content_hash, b.metadata, s.planned_material_ids,
            EXISTS (SELECT 1 FROM count_lines l WHERE l.session_id=s.id GROUP BY l.material_id HAVING count(*)>1),
            EXISTS (SELECT 1 FROM count_lines l
              LEFT JOIN staging_rows r ON r.id=l.source_row_id AND r.batch_id=b.id
              LEFT JOIN materials m ON m.id=l.material_id AND m.mode=b.mode
              WHERE l.session_id=s.id AND (r.id IS NULL OR m.id IS NULL)),
            uji_inventory_revision_superseded(b)
     FROM count_sessions s JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id
     WHERE b.warehouse_id=$1 AND b.mode='UJI' AND b.kind='COUNT' AND b.status='COMMITTED'
       AND ($2::uuid[] IS NULL OR s.cutoff_id=ANY($2)) AND ($4::uuid IS NULL OR s.id=$4)`,
    [warehouseId, cutoffIds ?? null, pair?.stock_snapshot_id ?? null, pair?.count_session_id ?? null],
  )).rows;
}

function resolve(
  warehouseId: string, actorId: string, stock: Candidate, count: Candidate, cutoff: ReconciliationCutoff,
  latestDate: string | null, latestStatus: ResolvedPair['latest_cutoff_status'],
): ResolvedPair {
  const stockBasis = readInventoryBasis(stock.metadata, 'STOCK')!;
  const countBasis = readInventoryBasis(count.metadata, 'COUNT')!;
  const planned = count.planned_material_ids?.slice().sort() ?? null;
  const context: PairContext = {
    ...cutoff,
    warehouse_id: warehouseId, mode: 'UJI', rules_version: RECONCILIATION_RULE_VERSION,
    tolerance_quantity: UJI_VARIANCE_TOLERANCE,
    stock_snapshot_id: stock.id, count_session_id: count.id, stock_batch_id: stock.batch_id, count_batch_id: count.batch_id,
    stock_basis: stockBasis, count_basis: countBasis,
    stock_source_hash: stock.source_hash, count_source_hash: count.source_hash,
    stock_content_hash: stock.content_hash, count_content_hash: count.content_hash,
    population_status: planned ? 'DECLARED' : 'UNKNOWN',
  };
  return {
    ok: true, context, planned_material_ids: planned,
    pair_fingerprint: createHash('sha256').update(stableJson([context, planned])).digest('hex'),
    can_commit: !stock.superseded && !count.superseded && stock.created_by === actorId && count.created_by === actorId,
    fallback: latestDate !== null && cutoff.cutoff_date < latestDate,
    latest_cutoff_date: latestDate, latest_cutoff_status: latestStatus,
  };
}

function pairsAtCutoff(candidates: readonly Candidate[], cutoff: ReconciliationCutoff) {
  const stocks = candidates.filter((source) => source.kind === 'STOCK' && !source.superseded);
  const counts = candidates.filter((source) => source.kind === 'COUNT' && !source.superseded);
  const pairs: [Candidate, Candidate][] = [];
  if (!stocks.length || !counts.length) return { pairs, rejection: 'NO_COMPLETE_PAIR' as const };

  const stockByBasis = new Map<string, Candidate[]>();
  for (const source of stocks) {
    const basis = eligibleBasis(source, cutoff);
    if (!basis || source.ambiguous_grain) continue;
    const key = basisKey(basis, cutoff.cutoff_id, basis.revision);
    const matches = stockByBasis.get(key) ?? [];
    matches.push(source);
    stockByBasis.set(key, matches);
  }
  for (const count of counts) {
    const basis = eligibleBasis(count, cutoff);
    if (!basis || count.ambiguous_grain) continue;
    for (const stock of stockByBasis.get(basisKey(basis, cutoff.cutoff_id, basis.stock_revision!)) ?? []) {
      if (assertPairEligible(stock, count, cutoff)) continue;
      pairs.push([stock, count]);
      if (pairs.length > 1) return { pairs, rejection: 'AMBIGUOUS_PAIR' as const };
    }
  }
  return { pairs, rejection: candidates.some((source) => source.ambiguous_grain)
    ? 'AMBIGUOUS_GRAIN' as const : 'INELIGIBLE_BASIS' as const };
}

/** Resolve the Phase 4 active pair for several independently scoped cutoffs in one source read. */
export async function resolveReconciliationCutoffs(
  client: PoolClient, warehouseId: string, cutoffs: readonly ReconciliationCutoff[],
): Promise<Array<{ cutoff: ReconciliationCutoff; result: ResolvedPair | UnavailablePair }>> {
  if (cutoffs.length === 0) return [];
  const sources = await readSources(client, warehouseId, cutoffs.map((cutoff) => cutoff.cutoff_id));
  const byCutoff = new Map<string, Candidate[]>();
  for (const source of sources) {
    const group = byCutoff.get(source.cutoff_id) ?? [];
    group.push(source);
    byCutoff.set(source.cutoff_id, group);
  }
  return cutoffs.map((cutoff) => {
    const { pairs, rejection } = pairsAtCutoff(byCutoff.get(cutoff.cutoff_id) ?? [], cutoff);
    return { cutoff, result: pairs.length === 1
      ? resolve(warehouseId, '', ...pairs[0], cutoff, null, 'COMPLETE')
      : { ok: false, code: rejection } };
  });
}

export async function resolveReconciliationPair(
  client: PoolClient, warehouseId: string, actorId: string,
  selection: { cutoffId?: string; pair?: ReconciliationPairIds; forWrite?: boolean } = {},
): Promise<ResolvedPair | UnavailablePair> {
  const { cutoffId, pair, forWrite } = selection;
  const sources = await readSources(client, warehouseId, cutoffId ? [cutoffId] : undefined, pair);
  const stock = pair ? sources.find((source) => source.kind === 'STOCK') : undefined;
  const count = pair ? sources.find((source) => source.kind === 'COUNT') : undefined;
  if (pair && (!stock || !count || (forWrite && (stock.created_by !== actorId || count.created_by !== actorId)))) {
    return { ok: false, code: 'PAIR_NOT_FOUND' };
  }
  if (stock && count && stock.cutoff_id !== count.cutoff_id) return { ok: false, code: 'CUTOFF_MISMATCH' };
  const cutoffs = (await client.query<ReconciliationCutoff>(
    `SELECT id::text AS cutoff_id, cutoff_date::text, cutoff_time::text, status AS cutoff_status
     FROM cutoff_contexts WHERE warehouse_id=$1 AND mode='UJI' AND ($2::uuid IS NULL OR id=$2)
     ORDER BY cutoff_date DESC,id ${forWrite ? 'FOR SHARE' : ''}`,
    [warehouseId, stock?.cutoff_id ?? cutoffId ?? null],
  )).rows;
  if ((pair || cutoffId) && cutoffs.length === 0) return { ok: false, code: 'PAIR_NOT_FOUND' };
  if (stock && count) {
    const cutoff = cutoffs[0];
    if (forWrite && (stock.superseded || count.superseded)) return { ok: false, code: 'INELIGIBLE_BASIS' };
    return assertPairEligible(stock, count, cutoff) ?? resolve(warehouseId, actorId, stock, count, cutoff, null, 'COMPLETE');
  }

  const cutoffsById = new Map(cutoffs.map((cutoff) => [cutoff.cutoff_id, cutoff]));
  const byCutoff = new Map<string, Candidate[]>();
  for (const source of sources) {
    if (!cutoffsById.has(source.cutoff_id) || source.superseded) continue;
    const group = byCutoff.get(source.cutoff_id) ?? [];
    group.push(source);
    byCutoff.set(source.cutoff_id, group);
  }
  const dateGroups = new Map<string, ReconciliationCutoff[]>();
  for (const cutoff of cutoffs) {
    const group = dateGroups.get(cutoff.cutoff_date) ?? [];
    group.push(cutoff);
    dateGroups.set(cutoff.cutoff_date, group);
  }
  const latestDate = cutoffs[0]?.cutoff_date ?? null;
  let latestStatus: ResolvedPair['latest_cutoff_status'] = 'INCOMPLETE';
  let unavailable: UnavailablePair['code'] = 'NO_COMPLETE_PAIR';
  for (const [date, day] of dateGroups) {
    const eligible: [Candidate, Candidate, ReconciliationCutoff][] = [];
    let status: ResolvedPair['latest_cutoff_status'] = 'INCOMPLETE';
    let rejection: UnavailablePair['code'] = 'NO_COMPLETE_PAIR';
    for (const cutoff of day) {
      const found = pairsAtCutoff(byCutoff.get(cutoff.cutoff_id) ?? [], cutoff);
      eligible.push(...found.pairs.map(([stock, count]): [Candidate,Candidate,ReconciliationCutoff] => [stock, count, cutoff]));
      if (found.rejection !== 'NO_COMPLETE_PAIR') {
        status = 'INELIGIBLE_BASIS';
        rejection = found.rejection;
      }
      if (eligible.length > 1) break;
    }
    if (eligible.length === 1) {
      const [chosenStock, chosenCount, cutoff] = eligible[0];
      return resolve(warehouseId, actorId, chosenStock, chosenCount, cutoff, latestDate,
        date === latestDate ? 'COMPLETE' : latestStatus);
    }
    if (eligible.length > 1) {
      return { ok: false, code: 'AMBIGUOUS_PAIR', latest_cutoff_date: latestDate,
        latest_cutoff_status: date === latestDate ? 'AMBIGUOUS_PAIR' : latestStatus };
    }
    if (date === latestDate) {
      latestStatus = status;
      unavailable = rejection;
    }
  }
  return { ok: false, code: unavailable, latest_cutoff_date: latestDate, latest_cutoff_status: latestStatus };
}

export async function evaluateReconciliationPair(client: PoolClient, pair: ResolvedPair) {
  const context = pair.context;
  const stock = await client.query<StockLineInput>(
    `SELECT id::text, material_id::text, uom, system_quantity::text, source_row_id::text
     FROM stock_lines WHERE snapshot_id=$1`, [context.stock_snapshot_id],
  );
  const count = await client.query<CountLineInput>(
    `SELECT id::text, material_id::text, uom, is_counted, physical_quantity::text, source_row_id::text
     FROM count_lines WHERE session_id=$1`, [context.count_session_id],
  );
  return reconcile({ stock: { context, lines: stock.rows }, count: { context, lines: count.rows },
    planned_material_ids: pair.planned_material_ids, tolerance_quantity: context.tolerance_quantity });
}
