import { assessInbound, type InboundExceptionInput } from '../inbound/inbound-assessment.js';
export { InvalidInboundExceptionInputError } from '../inbound/inbound-assessment.js';
export type { CommitmentEventInput, InboundExceptionInput, ReceivingEventInput } from '../inbound/inbound-assessment.js';

export type FinalException = 'delivery delay' | 'quantity mismatch';

export interface InboundException {
  inbound_id: string;
  is_final: boolean;
  final_exceptions: FinalException[];
  open_overdue: boolean;
}

export function evaluateInboundException(input: InboundExceptionInput) {
  const assessment = assessInbound(input);
  const finalExceptions: FinalException[] = [];
  if (assessment.time.status === 'LATE') finalExceptions.push('delivery delay');
  if (assessment.quantity.status === 'SHORT' || assessment.quantity.status === 'OVER') finalExceptions.push('quantity mismatch');
  return {
    inbound_id: input.inbound_id,
    is_final: assessment.lifecycle === 'FINAL',
    final_exceptions: finalExceptions,
    open_overdue: assessment.open_overdue,
    assessment,
    diagnostics: {
      closing_date: assessment.closing_date,
      promised_date: assessment.effective_commitment?.promised_date ?? null,
      total_received: assessment.quantity.observed_received_quantity,
      quantity_variance: assessment.quantity.variance,
      invalid_closing_refs: assessment.invalid_closing_refs,
      ambiguous_closing: assessment.ambiguous_closing,
      pending_decisions: ['OD-06'],
    },
  };
}

export type InboundExceptionEvaluation = ReturnType<typeof evaluateInboundException>;

/** Evaluasi batch; hasil mengikuti urutan input (tidak menghitung ganda). */
export function evaluateInboundExceptions(inputs: readonly InboundExceptionInput[]): InboundExceptionEvaluation[] {
  return inputs.map((input) => evaluateInboundException(input));
}

/** Proyeksi bentuk response API-06 (tanpa diagnostics). */
export function projectInboundException(evaluation: InboundExceptionEvaluation): InboundException {
  return {
    inbound_id: evaluation.inbound_id,
    is_final: evaluation.is_final,
    final_exceptions: [...evaluation.final_exceptions],
    open_overdue: evaluation.open_overdue,
  };
}

export interface InboundExceptionSummary {
  total: number;
  final: number;
  open: number;
  /** inbound_id unik per kategori; satu inbound boleh masuk dua kategori final (AC-11). */
  delivery_delay: string[];
  quantity_mismatch: string[];
  open_overdue: string[];
}

/** Ringkasan per kategori dengan hitungan inbound unik (AC-11; tanpa penjumlahan menyesatkan). */
export function summarizeInboundExceptions(evaluations: InboundExceptionEvaluation[]): InboundExceptionSummary {
  const deliveryDelay: string[] = [];
  const quantityMismatch: string[] = [];
  const openOverdue: string[] = [];
  let final = 0;
  let open = 0;

  for (const evaluation of evaluations) {
    if (evaluation.is_final) final += 1;
    else open += 1;
    if (evaluation.final_exceptions.includes('delivery delay')) deliveryDelay.push(evaluation.inbound_id);
    if (evaluation.final_exceptions.includes('quantity mismatch')) quantityMismatch.push(evaluation.inbound_id);
    if (evaluation.open_overdue) openOverdue.push(evaluation.inbound_id);
  }

  return {
    total: evaluations.length,
    final,
    open,
    delivery_delay: deliveryDelay,
    quantity_mismatch: quantityMismatch,
    open_overdue: openOverdue,
  };
}

/** Independent categories and a union of operational findings. Legacy total is the evaluated population. */
export function summarizeOperationalFindings(evaluations: readonly InboundExceptionEvaluation[]) {
  const operational = evaluations.filter((item) => item.open_overdue || item.final_exceptions.length > 0);
  const time = evaluations.filter((item) => item.final_exceptions.includes('delivery delay'));
  const quantity = evaluations.filter((item) => item.final_exceptions.includes('quantity mismatch'));
  const incomparable = evaluations.filter((item) => item.assessment.quantity.status === 'NOT_COMPARABLE');
  const count = (items: readonly InboundExceptionEvaluation[]) => new Set(items.map((item) => item.inbound_id)).size;
  return {
    operational_exception_count: count(operational),
    time_exception_count: count(time),
    quantity_exception_count: count(quantity),
    not_comparable_count: count(incomparable),
    data_quality_inbound_count: count(evaluations.filter((item) => item.assessment.data_quality.length > 0)),
  };
}
