import type { InboundConditionDto, InboundIssueCode, InboundIssueLinkDto, InboundOrderDto } from '@siris/contracts';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { isBusinessDate } from '../../shared/business-time.js';
import { sourceReference, uuid } from '../../shared/identifiers.js';
import { parseQuantity } from '../../shared/quantity.js';
import { evaluateInboundExceptions, type InboundExceptionEvaluation } from '../exception/inbound-exception.js';
import { readInboundObservations, type InboundMetadata } from './inbound-observations.repository.js';
import { inboundBusinessDate } from './inbound-time.js';

export const businessDate = z.string().length(10).refine(isBusinessDate);
export const inboundSearch = z.object({
  inbound_id: uuid.optional(), item_code: sourceReference.optional(), item_name: sourceReference.optional(),
  source_ref: sourceReference.optional(), po_ref: sourceReference.optional(), supplier_code: sourceReference.optional(),
  order_from: businessDate.optional(), order_to: businessDate.optional(), requested_from: businessDate.optional(),
  requested_to: businessDate.optional(), promise_from: businessDate.optional(), promise_to: businessDate.optional(),
  receipt_from: businessDate.optional(), receipt_to: businessDate.optional(),
  status: z.enum(['OPEN', 'FINAL', 'OVERDUE', 'LATE', 'SHORT', 'OVER', 'MATCH', 'PENDING', 'NOT_COMPARABLE', 'UNKNOWN']).optional(),
});
export type InboundSearch = z.infer<typeof inboundSearch>;

export function validInboundRanges(search: InboundSearch) {
  return [[search.order_from, search.order_to], [search.requested_from, search.requested_to],
    [search.promise_from, search.promise_to], [search.receipt_from, search.receipt_to],
  ].every(([from, to]) => !from || !to || from <= to);
}

function within(value: string | null | undefined, from?: string, to?: string): boolean {
  return (!from && !to) || (!!value && (!from || value >= from) && (!to || value <= to));
}

export async function selectInboundOrders(client: PoolClient, warehouseId: string, asOf: string, search: InboundSearch) {
  const { inputs, inboundMeta } = await readInboundObservations(client, warehouseId, asOf, {
    supplierCode: search.supplier_code, inboundId: search.inbound_id, itemCode: search.item_code,
    itemName: search.item_name, sourceReference: search.source_ref, poReference: search.po_ref,
  });
  const byId = new Map(inputs.map((input) => [input.inbound_id, input]));
  const evaluations = evaluateInboundExceptions(inputs).filter(({ assessment, inbound_id }) => {
    const metadata = inboundMeta.get(inbound_id)!;
    if (!within(metadata.order_date, search.order_from, search.order_to) ||
        !within(assessment.requested_date, search.requested_from, search.requested_to) ||
        !within(assessment.effective_commitment?.promised_date, search.promise_from, search.promise_to)) return false;
    const status = search.status;
    if (status && status !== assessment.lifecycle && status !== assessment.quantity.status &&
        !(status === 'OVERDUE' && assessment.open_overdue) && !(status === 'LATE' && assessment.time.status === 'LATE')) return false;
    if (!search.receipt_from && !search.receipt_to) return true;
    const active = new Set(assessment.active_receipt_refs);
    return byId.get(inbound_id)!.receiving_events.some((receipt) =>
      active.has(receipt.event_ref) && (!receipt.is_closing || (parseQuantity(receipt.received_quantity) ?? 0n) > 0n) &&
      within(inboundBusinessDate(receipt.received_at), search.receipt_from, search.receipt_to),
    );
  });
  return { evaluations, inboundMeta };
}

type CaseLink = { id: string; inbound_id: string; issue: InboundIssueCode; state: string };

export async function readInboundCaseLinks(client: PoolClient, warehouseId: string, ids: readonly string[]) {
  if (!ids.length) return [];
  const { rows: [schema] } = await client.query<{ available: boolean }>(
    "SELECT to_regclass('resolution_cases') IS NOT NULL AS available",
  );
  if (!schema?.available) return [];
  return (await client.query<CaseLink>(
    `SELECT id::text,inbound_id::text,issue,state FROM resolution_cases
     WHERE warehouse_id=$1 AND mode='UJI' AND inbound_id=ANY($2::uuid[])
       AND issue IN ('DELIVERY_DELAY','QUANTITY_MISMATCH')`, [warehouseId, ids],
  )).rows;
}

export function issueLinks(evaluation: InboundExceptionEvaluation, warehouseId: string, cases: readonly CaseLink[]): InboundIssueLinkDto[] {
  return evaluation.final_exceptions.map((exception) => {
    const issue: InboundIssueCode = exception === 'delivery delay' ? 'DELIVERY_DELAY' : 'QUANTITY_MISMATCH';
    const match = cases.find((item) => item.inbound_id === evaluation.inbound_id && item.issue === issue);
    return { issue, inbound_id: evaluation.inbound_id, warehouse_id: warehouseId, mode: 'UJI', case_id: match?.id ?? null,
      case_state: match?.state ?? null };
  });
}

export function projectInboundOrder(evaluation: InboundExceptionEvaluation, metadata: InboundMetadata,
  warehouseId: string, cases: readonly CaseLink[]): InboundOrderDto {
  const { assessment } = evaluation;
  return {
    inbound_id: metadata.id, source_ref: metadata.source_ref, po_ref: metadata.po_ref, line_ref: metadata.line_ref,
    material_code: metadata.material_code, material_name: metadata.material_name,
    material_name_basis: metadata.material_name === null ? null : 'CURRENT_MASTER',
    supplier_code: metadata.supplier_code, supplier_name: metadata.supplier_name, order_date: metadata.order_date,
    order_date_reason: metadata.order_date === null ? 'SOURCE_FIELD_UNAVAILABLE' : null,
    requested_date: metadata.requested_date, release_date: assessment.release_date,
    initial_promised_date: assessment.original_commitment?.promised_date ?? null,
    effective_promised_date: assessment.effective_commitment?.promised_date ?? null,
    last_observed_receipt_at: assessment.quantity.last_observed_receipt_at, closing_at: assessment.closing_at,
    expected_quantity: metadata.expected_quantity,
    observed_received_quantity: assessment.quantity.observed_receipt_count || assessment.lifecycle === 'FINAL'
      ? assessment.quantity.observed_received_quantity : null,
    remaining_quantity: assessment.quantity.remaining_quantity, variance: assessment.quantity.variance, uom: metadata.uom,
    lifecycle: assessment.lifecycle, quantity_status: assessment.quantity.status, open_overdue: assessment.open_overdue,
    final_issues: issueLinks(evaluation, warehouseId, cases),
  };
}

export async function readInboundAssessmentRevision(client: PoolClient, warehouseId: string, inboundId: string,
  correctionId: string, asOf: string) {
  const { rows: [schema] } = await client.query<{ available: boolean }>(
    "SELECT to_regclass('inbound_assessment_revisions') IS NOT NULL AS available",
  );
  if (!schema?.available) return null;
  const { rows: [revision] } = await client.query<{
    inbound_id: string; correction_id: string; correction_version: number; effective_at: string;
    as_of: string; rules_version: string; assessment: InboundExceptionEvaluation;
  }>(
    `SELECT inbound_id::text,correction_id::text,correction_version,
            to_char(effective_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS effective_at,
            as_of::text,rules_version,assessment
     FROM inbound_assessment_revisions WHERE warehouse_id=$1 AND mode='UJI' AND inbound_id=$2 AND correction_id=$3
       AND effective_at<(($4::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta')`, [warehouseId, inboundId, correctionId, asOf],
  );
  return revision ?? null;
}

export async function readInboundDetails(client: PoolClient, warehouseId: string, evaluation: InboundExceptionEvaluation) {
  const { rows: [schema] } = await client.query<{ details: boolean; corrections: boolean }>(
    `SELECT to_regclass('receipt_inspections') IS NOT NULL AS details,
            to_regclass('correction_recompute_jobs') IS NOT NULL AS corrections`,
  );
  const inboundId = evaluation.inbound_id;
  const asOf = evaluation.assessment.as_of;
  const active = new Set(evaluation.assessment.active_receipt_refs);
  const inspections = schema?.details ? (await client.query<Omit<InboundConditionDto, 'receipt_active'>>(
    `SELECT v.id::text,v.receipt_id::text,e.event_ref,v.inspection_ref,v.evidence_ref,
            to_char(v.inspected_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS inspected_at,
            v.inspected_quantity::text,v.good_quantity::text,v.damaged_quantity::text,e.uom
     FROM receipt_inspections v JOIN receiving_events e ON e.id=v.receipt_id AND e.inbound_id=v.inbound_id
     WHERE v.inbound_id=$1 AND v.warehouse_id=$2 AND v.mode='UJI'
       AND v.inspected_at<(($3::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta')
     ORDER BY v.inspected_at,v.id`, [inboundId, warehouseId, asOf],
  )).rows.map((inspection) => ({ ...inspection, receipt_active: active.has(inspection.event_ref) })) : [];

  const corrections = schema?.corrections ? (await client.query<{
    correction_id: string; version: number; effective_at: string; recompute_status: 'PENDING' | 'READY' | 'FAILED';
  }>(
    `SELECT c.id::text AS correction_id,c.version,
            to_char(c.effective_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS effective_at,j.status AS recompute_status
     FROM inbound_references i JOIN correction_requests c ON c.warehouse_id=i.warehouse_id AND c.mode=i.mode
       AND c.state='APPLIED' AND c.workflow_kind='COMMITTED'
     JOIN correction_revisions r ON r.request_id=c.id AND r.revision=c.reviewed_revision
     JOIN staging_rows s ON s.id=r.replacement_row_id AND s.batch_id=r.replacement_batch_id
     JOIN correction_recompute_jobs j ON j.correction_id=c.id AND j.warehouse_id=i.warehouse_id AND j.mode=i.mode AND j.domain='INBOUND'
     WHERE i.id=$1 AND i.warehouse_id=$2 AND i.mode='UJI'
       AND i.source_ref=COALESCE(s.normalized_payload->>'inbound_source_ref',s.normalized_payload->>'source_ref')
       AND c.effective_at<(($3::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta')
     ORDER BY c.effective_at,c.id`, [inboundId, warehouseId, asOf],
  )).rows : [];

  const initial = evaluation.assessment.original_commitment;
  let previous = initial?.promised_date ?? null;
  const changes = evaluation.assessment.eligible_commitment_history.filter((event) => event.event_type === 'CHANGE').map((event) => {
    const change = { ...event, previous_promised_date: previous };
    previous = event.promised_date;
    return change;
  });
  const inspectionStatus = inspections.some((inspection) => inspection.receipt_active) ? 'AVAILABLE'
    : inspections.length ? 'HISTORICAL_ONLY' : 'SOURCE_UNAVAILABLE';
  return { inspections, inspection_status: inspectionStatus,
    corrections, commitment_changes: changes };
}
