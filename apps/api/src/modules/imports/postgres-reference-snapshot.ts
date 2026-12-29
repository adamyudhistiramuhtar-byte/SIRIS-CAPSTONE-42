import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { stableJson } from '../import-validation/fingerprint.js';
import type { ImportKind, ReferenceSnapshot, ReferenceLookupContext, CutoffReference } from '../import-validation/types.js';
import type { ImportDependencies } from './import-dependencies.js';
import { inventorySourceContentHash } from './inventory-source-content.js';

interface InventorySourceMatch { id: string; same_file: boolean }

async function findExistingInventorySource(
  client: PoolClient, context: ReferenceLookupContext, deps: ImportDependencies,
): Promise<InventorySourceMatch | undefined> {
  if (!deps.cutoffId || (context.kind !== 'STOCK' && context.kind !== 'COUNT')) return;
  const scope = [context.warehouseId, context.mode, context.kind, deps.cutoffId];
  const { rows: [indexed] } = await client.query<InventorySourceMatch>(
    `SELECT id::text, (source_hash=$5 OR inventory_content_hash=$8) AS same_file FROM import_batches
     WHERE warehouse_id=$1 AND mode=$2 AND kind=$3 AND cutoff_id=$4 AND status='COMMITTED'
       AND (
         inventory_content_hash=$8 OR
         ($9::jsonb IS NULL AND metadata->'inventory_basis' IS NULL
           AND (source_hash=$5 OR (source_reference=$6 AND metadata->>'source_name'=$7))) OR
         ($9::jsonb IS NOT NULL
           AND metadata->'inventory_basis'->>'scenario_ref'=$9::jsonb->>'scenario_ref'
           AND metadata->'inventory_basis'->>'population_ref'=$9::jsonb->>'population_ref'
           AND metadata->'inventory_basis'->>'revision'=$9::jsonb->>'revision')
       )
     ORDER BY same_file DESC NULLS LAST, id LIMIT 1`,
    [...scope, deps.sourceHash, deps.sourceReference, deps.sourceName, deps.inventoryContentHash ?? null,
      deps.inventoryBasis ? JSON.stringify(deps.inventoryBasis) : null],
  );
  if (indexed || !deps.inventoryContentHash || deps.inventoryBasis) return indexed;

  // Legacy rows can be compared only when their entire normalized staged source still exists.
  const { rows } = await client.query<{
    batch_id: string; source_adapter_version: string; row_count: number;
    raw: Record<string, unknown>; normalized: Record<string, unknown> | null;
  }>(
    `SELECT b.id::text AS batch_id, b.source_adapter_version, b.row_count,
            r.raw_payload AS raw, r.normalized_payload AS normalized
     FROM import_batches b JOIN staging_rows r ON r.batch_id=b.id
     WHERE b.warehouse_id=$1 AND b.mode=$2 AND b.kind=$3 AND b.cutoff_id=$4
       AND b.status='COMMITTED' AND (b.inventory_content_hash IS NULL OR b.validation_version IS DISTINCT FROM 'siris-uji-import/4')
       AND b.metadata->'inventory_basis' IS NULL
       AND b.source_adapter_version IN ('uji-fixture/proposed-0.1','uji-tabular/candidate-0.1','uji-tabular/candidate-0.2','uji-tabular/candidate-0.3')
     ORDER BY b.id, r.component, r.row_number`,
    scope,
  );
  const batches = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = batches.get(row.batch_id) ?? [];
    group.push(row);
    batches.set(row.batch_id, group);
  }
  for (const [id, group] of batches) {
    const first = group[0];
    if (group.length !== first.row_count || !group.every((row) => row.normalized !== null)) continue;
    const hash = inventorySourceContentHash(
      { kind: context.kind, source_adapter_version: first.source_adapter_version },
      group.map((row) => ({ ...row, normalized: row.normalized! })),
    );
    if (hash === deps.inventoryContentHash) return { id, same_file: true };
  }
}

export async function readUjiReferenceSnapshot(
  client: PoolClient,
  context: ReferenceLookupContext,
  dependencies: ImportDependencies,
  lock = false,
): Promise<ReferenceSnapshot> {
  if (context.mode !== 'UJI') throw new Error('REFERENCE_MODE_UNSUPPORTED');
  const share = lock ? 'FOR SHARE' : '';
  const scope = { mode: 'UJI' as const, warehouseId: context.warehouseId };
  const scopeParams = [context.warehouseId, context.mode];
  const materials = dependencies.materialCodes.length ? (await client.query<{ id: string; code: string }>(
    `SELECT id::text, code FROM materials WHERE mode = $1 AND code = ANY($2::text[]) ORDER BY code ${share}`,
    [context.mode, dependencies.materialCodes],
  )).rows : [];
  const suppliers = dependencies.supplierCodes.length ? (await client.query<{ id: string; code: string }>(
    `SELECT id::text, code FROM suppliers WHERE mode = $1 AND code = ANY($2::text[]) ORDER BY code ${share}`,
    [context.mode, dependencies.supplierCodes],
  )).rows : [];
  const cutoffs = dependencies.cutoffId ? (await client.query<{ id: string; status: CutoffReference['status']; cutoff_date: string; cutoff_time: string }>(
    `SELECT id::text, status, cutoff_date::text, cutoff_time::text FROM cutoff_contexts
     WHERE warehouse_id=$1 AND mode=$2 AND id=$3 ${share}`,
    [...scopeParams, dependencies.cutoffId],
  )).rows : [];
  const expected = dependencies.inboundRefs.length ? (await client.query<{
    id: string; source_ref: string; material_id: string; supplier_id: string;
    uom: string; requested_date: string; expected_quantity: string;
  }>(
    `SELECT id::text, source_ref, material_id::text, supplier_id::text, uom,
            requested_date::text, expected_quantity::text
     FROM inbound_references WHERE warehouse_id=$1 AND mode=$2 AND source_ref=ANY($3::text[])
     ORDER BY source_ref ${share}`,
    [...scopeParams, dependencies.inboundRefs],
  )).rows : [];
  const commitments = (context.kind === 'COMMITMENT' || dependencies.closingInboundRefs?.length) ? (await client.query<{
    inbound_source_ref: string; event_ref: string; event_type: 'INITIAL' | 'CHANGE'; event_at: string; promised_date: string;
  }>(
    `SELECT r.source_ref AS inbound_source_ref, c.event_ref, c.event_type, c.promised_date::text,
            to_char(c.event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS event_at
     FROM commitment_events c JOIN inbound_references r ON r.id=c.inbound_id
     WHERE r.warehouse_id=$1 AND r.mode=$2 AND r.source_ref=ANY($3::text[])
       AND ($6='COMMITMENT' OR r.source_ref=ANY($5::text[]) OR c.event_type='INITIAL' OR EXISTS (
         SELECT 1 FROM jsonb_to_recordset($4::jsonb) AS k(inbound_ref text, event_ref text)
         WHERE k.inbound_ref=r.source_ref AND k.event_ref=c.event_ref
       ))
     ORDER BY r.source_ref, c.event_at, c.event_ref`,
    [...scopeParams, dependencies.inboundRefs, JSON.stringify(dependencies.events), dependencies.closingInboundRefs ?? [], context.kind],
  )).rows : [];
  const receipts = (context.kind === 'RECEIVING' || context.kind === 'COMMITMENT') ? (await client.query<{
    inbound_source_ref: string; event_ref: string; is_closing: boolean;
    received_at: string; correction_at: string | null; supersedes_ref: string | null; uom: string;
  }>(
    `SELECT r.source_ref AS inbound_source_ref, e.event_ref, e.is_closing, e.uom,
            to_char(e.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS received_at,
            to_char(e.correction_event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS correction_at,
            target.event_ref AS supersedes_ref
     FROM receiving_events e JOIN inbound_references r ON r.id=e.inbound_id
     LEFT JOIN receiving_events target ON target.id=e.supersedes_receiving_id AND target.inbound_id=e.inbound_id
     WHERE r.warehouse_id=$1 AND r.mode=$2 AND r.source_ref=ANY($3::text[])
       AND (e.is_closing OR r.source_ref=ANY($5::text[]) OR ($6='RECEIVING' AND EXISTS (
         SELECT 1 FROM jsonb_to_recordset($4::jsonb) AS k(inbound_ref text, event_ref text)
         WHERE k.inbound_ref=r.source_ref AND k.event_ref=e.event_ref
       )))
     ORDER BY r.source_ref, e.event_ref`,
    [...scopeParams, dependencies.inboundRefs, JSON.stringify(dependencies.events),
      [...(dependencies.closingInboundRefs ?? []), ...(dependencies.correctionInboundRefs ?? [])], context.kind],
  )).rows : [];
  const existingSource = await findExistingInventorySource(client, context, dependencies);
  const committedInspectionRefs = dependencies.inspectionRefs ? (await client.query<{ inspection_ref: string }>(
    `SELECT inspection_ref FROM receipt_inspections WHERE warehouse_id=$1 AND mode=$2 AND inspection_ref=ANY($3::text[])
     ORDER BY inspection_ref`, [...scopeParams, dependencies.inspectionRefs],
  )).rows.map((row) => row.inspection_ref) : undefined;
  const basis = dependencies.inventoryBasis;
  const target = basis?.supersedes_revision ? (await client.query<{ id: string; superseded: boolean }>(
    `SELECT b.id::text, uji_inventory_revision_superseded(b) AS superseded FROM import_batches b
     WHERE warehouse_id=$1 AND mode=$2 AND kind=$3 AND cutoff_id=$4 AND status='COMMITTED'
       AND metadata->'inventory_basis'->>'scenario_ref'=$5 AND metadata->'inventory_basis'->>'population_ref'=$6
       AND metadata->'inventory_basis'->>'revision'=$7`,
    [...scopeParams, context.kind, dependencies.cutoffId, basis.scenario_ref, basis.population_ref, basis.supersedes_revision],
  )).rows[0] : undefined;

  const version = createHash('sha256').update(stableJson({
    dependencies, materials, suppliers, cutoffs, expected, commitments, receipts, existingSource, target,
    ...(committedInspectionRefs ? { committedInspectionRefs } : {}),
  })).digest('hex');
  return {
    version,
    materials: materials.map(({ code }) => ({ ...scope, code, uom: '' })),
    suppliers: suppliers.map(({ code }) => ({ ...scope, code })),
    expected: expected.map((row) => ({ ...scope, sourceRef: row.source_ref, committed: true, uom: row.uom })),
    commitments: commitments.map((row) => ({
      ...scope, inboundSourceRef: row.inbound_source_ref, eventRef: row.event_ref,
      eventType: row.event_type, eventAt: row.event_at, committed: true,
    })),
    receipts: receipts.map((row) => ({
      ...scope, inboundSourceRef: row.inbound_source_ref, eventRef: row.event_ref, isClosing: row.is_closing,
      receivedAt: row.received_at, correctionAt: row.correction_at, supersedesRef: row.supersedes_ref, uom: row.uom,
    })),
    cutoffs: cutoffs.map(({ id, status, cutoff_date }) => ({ ...scope, id, status, businessDate: cutoff_date })),
    inventoryReplacement: basis?.supersedes_revision ? target ? target.superseded ? 'SUPERSEDED' : 'ACTIVE' : 'NOT_FOUND' : undefined,
    existingSource: existingSource ? (existingSource.same_file ? 'DUPLICATE' : 'CONFLICT') : undefined,
    ...(committedInspectionRefs ? { committedInspectionRefs } : {}),
    matchingInventoryBatchId: existingSource?.same_file ? existingSource.id : undefined,
  };
}

export function referenceSnapshotHash(snapshot: ReferenceSnapshot): string {
  return createHash('sha256').update(stableJson(snapshot)).digest('hex');
}

export function normalizedContractForAdapter(kind: ImportKind, sourceAdapterVersion: string): string | undefined {
  if (
    ['EXPECTED', 'COMMITMENT', 'RECEIVING', 'STOCK', 'COUNT'].includes(kind) &&
    (sourceAdapterVersion === 'uji-fixture/proposed-0.1' ||
      (kind === 'STOCK' && sourceAdapterVersion === 'uji-fixture/stock-0.2') ||
      (kind === 'STOCK' ? ['uji-tabular/stock-0.2', 'uji-tabular/stock-0.3', 'uji-tabular/stock-0.4'].includes(sourceAdapterVersion)
        : ['uji-tabular/candidate-0.1', 'uji-tabular/candidate-0.2', 'uji-tabular/candidate-0.3'].includes(sourceAdapterVersion)))
  ) return 'proposed-0.1';
  return undefined;
}
