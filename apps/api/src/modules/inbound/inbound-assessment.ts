import { isBusinessDate } from '../../shared/business-time.js';
import { formatQuantity, parseQuantity } from '../../shared/quantity.js';
import { canReplaceReceipt } from './inbound-correction.js';
import { inboundBusinessDate, inboundInstantMicros } from './inbound-time.js';

export const INBOUND_ASSESSMENT_RULES = 'uji-inbound/3';

export interface CommitmentEventInput {
  event_ref: string;
  event_type: 'INITIAL' | 'CHANGE';
  promised_date: string;
  event_at: string;
}

export interface ReceivingEventInput {
  event_ref: string;
  received_quantity: string;
  received_at: string;
  uom?: string;
  is_closing: boolean;
  closing_reference: string | null;
  physical_delivery_ref?: string | null;
  supersedes_event_ref?: string | null;
  correction_event_at?: string | null;
}

export interface InboundExceptionInput {
  inbound_id: string;
  requested_date: string;
  expected_quantity: string;
  expected_uom: string | null;
  supplier_id?: string;
  material_id?: string;
  release_date?: string | null;
  reference_missing?: boolean;
  commitment_events: CommitmentEventInput[];
  receiving_events: ReceivingEventInput[];
  as_of: string;
  source_coverage?: 'UNKNOWN';
}

export type InboundQualityIssue = 'SOURCE_COVERAGE_UNKNOWN' | 'MISSING_REFERENCE' | 'MISSING_COMMITMENT' |
  'MISSING_DELIVERY_TIME' | 'UNSUPPORTED_UOM' | 'INVALID_CLOSING' | 'INVALID_CORRECTION' | 'POST_CLOSING_EVENT';

export class InvalidInboundExceptionInputError extends Error {
  readonly code = 'INVALID_INBOUND_EXCEPTION_INPUT';

  constructor(readonly field: string, message: string) {
    super(message);
    this.name = 'InvalidInboundExceptionInputError';
  }
}

function requireDate(value: string, field: string): string {
  if (!isBusinessDate(value)) throw new InvalidInboundExceptionInputError(field, 'Tanggal bisnis inbound tidak sah.');
  return value;
}

function requireQuantity(value: string, field: string): bigint {
  const parsed = parseQuantity(value);
  if (parsed === null || value.startsWith('-')) {
    throw new InvalidInboundExceptionInputError(field, 'Kuantitas harus berupa desimal nonnegatif.');
  }
  return parsed;
}

function orderedVisible<T extends { event_ref: string }>(
  events: readonly T[], asOf: string, getEventAt: (event: T) => string,
) {
  return events.flatMap((event) => {
    const instant = getEventAt(event);
    const time = inboundInstantMicros(instant);
    const businessDate = inboundBusinessDate(instant);
    if (time === null || businessDate === null) {
      throw new InvalidInboundExceptionInputError('event_at', 'Timestamp inbound ber-offset tidak sah.');
    }
    return businessDate <= asOf ? [{ event, instant, time, businessDate }] : [];
  }).sort((left, right) => {
    if (left.time !== right.time) return left.time < right.time ? -1 : 1;
    if (left.event.event_ref === right.event.event_ref) return 0;
    return left.event.event_ref < right.event.event_ref ? -1 : 1;
  });
}

function receiptRevision(event: ReceivingEventInput) {
  return { occurrenceAt: event.received_at, correctionAt: event.correction_event_at, uom: event.uom, closing: event.is_closing };
}

/** Assess live event-time facts with an explicit Asia/Jakarta date and no I/O. */
export function assessInbound(input: InboundExceptionInput) {
  const requestedDate = requireDate(input.requested_date, 'requested_date');
  const asOf = requireDate(input.as_of, 'as_of');
  const expected = requireQuantity(input.expected_quantity, 'expected_quantity');
  const quality = new Set<InboundQualityIssue>(['SOURCE_COVERAGE_UNKNOWN', 'MISSING_DELIVERY_TIME']);
  if (input.reference_missing) quality.add('MISSING_REFERENCE');

  const commitments = orderedVisible(input.commitment_events, asOf, (event) => event.event_at);
  const receipts = orderedVisible(input.receiving_events, asOf, (event) => event.correction_event_at ?? event.received_at);
  const closingCandidates = receipts.filter(({ event }) => event.is_closing);
  const invalidClosings = closingCandidates.filter(({ event }) =>
    !event.closing_reference?.trim() || !!event.supersedes_event_ref || !!event.correction_event_at,
  );
  const validClosings = closingCandidates.filter((candidate) => !invalidClosings.includes(candidate));
  const closing = validClosings.length === 1 && invalidClosings.length === 0 ? validClosings[0] : null;
  if (invalidClosings.length || validClosings.length > 1) quality.add('INVALID_CLOSING');

  const visibleCommitments = commitments.filter(({ time }) => !closing || time <= closing.time);
  const initials = visibleCommitments.filter(({ event }) => event.event_type === 'INITIAL');
  const original = initials.length === 1 ? initials[0] : null;
  // INITIAL wins over a CHANGE with an earlier time. A tied CHANGE is visible once INITIAL exists.
  const eligibleChanges = original ? visibleCommitments.filter(({ event, time }) =>
    event.event_type === 'CHANGE' && time >= original.time,
  ) : [];
  const effective = eligibleChanges.at(-1) ?? original;
  if (!effective) quality.add('MISSING_COMMITMENT');

  const active = new Map<string, ReceivingEventInput>();
  for (const { event, time } of receipts) {
    if (closing && time > closing.time) {
      quality.add('POST_CLOSING_EVENT');
      continue;
    }
    if (event.supersedes_event_ref || event.correction_event_at) {
      const target = event.supersedes_event_ref ? active.get(event.supersedes_event_ref) : undefined;
      if (!target || !canReplaceReceipt(receiptRevision(target), receiptRevision(event))) {
        quality.add('INVALID_CORRECTION');
        continue;
      }
      active.delete(target.event_ref);
    }
    active.set(event.event_ref, event);
  }
  if (commitments.length !== visibleCommitments.length) quality.add('POST_CLOSING_EVENT');

  const byUom = new Map<string | null, bigint>();
  let lastReceipt: { occurrence: string; time: bigint } | null = null;
  let observedReceiptCount = 0;
  for (const event of active.values()) {
    const quantity = requireQuantity(event.received_quantity, 'received_quantity');
    if (!event.is_closing || quantity > 0n) observedReceiptCount++;
    const uom = event.uom ?? null;
    byUom.set(uom, (byUom.get(uom) ?? 0n) + quantity);
    const time = inboundInstantMicros(event.received_at);
    if (quantity > 0n && time !== null && (!lastReceipt || time > lastReceipt.time)) {
      lastReceipt = { occurrence: event.received_at, time };
    }
  }

  const comparableUom = !!input.expected_uom && [...byUom.keys()].every((uom) => uom === input.expected_uom);
  if (!comparableUom) quality.add('UNSUPPORTED_UOM');
  const observed = comparableUom ? (byUom.values().next().value ?? 0n) : null;
  const incomparable = !comparableUom || quality.has('INVALID_CORRECTION');
  const variance = !incomparable && observed !== null && byUom.size ? observed - expected : null;
  const quantityStatus: 'NOT_COMPARABLE' | 'UNKNOWN' | 'PENDING' | 'SHORT' | 'OVER' | 'MATCH' = incomparable ? 'NOT_COMPARABLE'
    : variance === null ? 'UNKNOWN'
    : !closing ? 'PENDING'
    : variance < 0n ? 'SHORT' : variance > 0n ? 'OVER' : 'MATCH';
  // A closing marker alone provides no evidence of physical delivery.
  const physical = closing?.event.physical_delivery_ref?.trim() &&
    requireQuantity(closing.event.received_quantity, 'received_quantity') > 0n ? closing : null;
  if (physical) quality.delete('MISSING_DELIVERY_TIME');
  const timeStatus = closing && effective
    ? closing.businessDate > requireDate(effective.event.promised_date, 'promised_date') ? 'LATE' : 'ON_TIME'
    : 'UNKNOWN';

  return {
    inbound_id: input.inbound_id,
    as_of: asOf,
    rules_version: INBOUND_ASSESSMENT_RULES,
    lifecycle: closing ? 'FINAL' as const : 'OPEN' as const,
    requested_date: requestedDate,
    supplier_id: input.supplier_id ?? null,
    material_id: input.material_id ?? null,
    release_date: input.release_date ?? null,
    original_commitment: original?.event ?? null,
    effective_commitment: effective?.event ?? null,
    commitment_history: commitments.map(({ event }) => event),
    eligible_commitment_history: visibleCommitments.map(({ event }) => event),
    closing_at: closing?.instant ?? null,
    closing_date: closing?.businessDate ?? null,
    closing_reference: closing?.event.closing_reference ?? null,
    open_overdue: !closing && asOf > requestedDate,
    time: { status: timeStatus, basis: closing ? 'CLOSING_PROXY' as const : 'UNAVAILABLE' as const,
      physical_delivery_at: physical?.instant ?? null,
      physical_delivery_status: physical ? 'DOCUMENTED_UJI' as const : 'UNKNOWN' as const },
    quantity: {
      status: quantityStatus,
      expected_uom: input.expected_uom,
      observed_receipt_count: observedReceiptCount,
      observed_received_quantity: observed === null ? null : formatQuantity(observed),
      observed_by_uom: [...byUom].map(([uom, value]) => ({ uom, quantity: formatQuantity(value) })),
      remaining_quantity: variance === null ? null : formatQuantity(variance < 0n ? -variance : 0n),
      variance: variance === null ? null : formatQuantity(variance),
      progress: observed === null || incomparable ? 'UNKNOWN' as const
        : observed === 0n ? 'NONE' as const : observed < expected ? 'PARTIAL' as const : 'FULL' as const,
      last_observed_receipt_at: lastReceipt?.occurrence ?? null,
    },
    active_receipt_refs: [...active.keys()],
    source_coverage: input.source_coverage ?? 'UNKNOWN',
    data_quality: [...quality],
    invalid_closing_refs: invalidClosings.map(({ event }) => event.event_ref),
    ambiguous_closing: validClosings.length > 1,
  };
}
