import { calculateSupplierMetrics, type SupplierMetricSource, type InboundRecord } from '../../features/supplier-metrics/index.js';
import type { ExclusionSummary, MetricResult, SupplierMetricsResult } from '../../features/supplier-metrics/types.js';
import { jakartaBusinessDate } from '../../shared/business-time.js';
import { inboundInstantMicros } from '../inbound/inbound-time.js';
import { metricDefinition, SUPPLIER_EVALUATION_VERSION } from './metric-registry.js';

export interface EvaluationPeriod {
  from?: string;
  to?: string;
  asOf: string;
}

function inPeriod(date: string | null, period: EvaluationPeriod): boolean {
  return date !== null && date <= (period.to ?? period.asOf) && (period.from === undefined || date >= period.from);
}

function withProvenance(metric: MetricResult, population: number, period: EvaluationPeriod, domainRules: string,
                        timeBasis?: string) {
  const definition = metricDefinition(metric.metric);
  const limit = 100;
  return {
    ...metric,
    metric_code: metric.metric,
    rules_version: SUPPLIER_EVALUATION_VERSION,
    domain_rules_version: domainRules,
    cohort_anchor: definition.cohort_anchor,
    population_count: population,
    eligible_count: metric.metric === 'S_CHANGE' ? metric.value ?? 0 : metric.denominator ?? 0,
    insufficient_data: metric.value === null,
    source_coverage: 'UNKNOWN',
    time_basis: timeBasis ?? null,
    period: { from: period.from ?? null, to: period.to ?? period.asOf, as_of: period.asOf },
    source_ref_count: metric.source_refs.length,
    source_refs: metric.source_refs.slice(0, limit),
    exclusion_reasons: metric.exclusions.map(({ reason, count }) => ({ reason, count })),
    exclusions: metric.exclusions.map((item: ExclusionSummary) => ({ ...item, source_refs: item.source_refs.slice(0, limit) })),
  };
}

/** Project canonical facts with explicit dates. Raw fixture data remains usable by fixture tests. */
export function evaluateSupplierPerformance(
  source: SupplierMetricSource, fixtureVersion: string, period: EvaluationPeriod, domainRules: string,
) {
  const factsByRef = source.canonical;
  const closingDate = (record: InboundRecord) => factsByRef?.get(record.inbound_ref)?.closing_date ?? record.final_arrival_date;
  const quantityInbound = source.inbound.filter((record) => inPeriod(
    record.status === 'OPEN' ? record.requested_date : closingDate(record), period,
  ));
  const timeInbound = source.inbound.filter((record) => {
    if (record.status === 'OPEN') return inPeriod(record.requested_date, period);
    if (!record.final_arrival_date) return true; // Unknown completion cannot be assigned to a period.
    return inPeriod(record.final_arrival_date, period);
  });
  const visibleChanges = source.commitments.filter((event) => {
    if (event.event_type !== 'CHANGE' || !event.event_at) return false;
    const time = inboundInstantMicros(event.event_at);
    if (time === null || !inPeriod(jakartaBusinessDate(new Date(event.event_at)), period)) return false;
    if (!factsByRef) return true;
    const facts = factsByRef.get(event.inbound_ref);
    const initialTime = facts?.original_commitment ? inboundInstantMicros(facts.original_commitment.event_at) : null;
    return initialTime !== null && time >= initialTime;
  });
  const result: SupplierMetricsResult = calculateSupplierMetrics(
    { ...source, inbound: quantityInbound }, fixtureVersion,
    { ...source, commitments: visibleChanges }, { ...source, inbound: timeInbound },
  );
  const documented = timeInbound.some((item) => item.status === 'FINAL' && item.final_arrival_date !== null);
  const timeBasis = factsByRef ? (documented ? 'DOCUMENTED_UJI' : 'UNAVAILABLE') : 'SYNTHETIC_FIXTURE';
  const annotateTime = (metric: MetricResult) => withProvenance(
    factsByRef && metric.value === null && metric.exclusions.some(({ reason }) => reason === 'MISSING_PHYSICAL_COMPLETION')
      ? { ...metric, unavailable_reason: 'MISSING_PHYSICAL_COMPLETION' } : metric,
    timeInbound.length, period, domainRules, timeBasis,
  );
  const { s_change: changes } = result.metrics;
  const validHistories = factsByRef ? [...factsByRef.values()].filter((fact) => fact.original_commitment !== null).length : null;
  const changeMetric = { ...changes, numerator: null,
    ...(source.inbound.length === 0 ? { value: null, unavailable_reason: 'NO_ELIGIBLE_DATA' }
      : validHistories === 0 ? { value: null, unavailable_reason: 'NO_VALID_COMMITMENT_HISTORY' } : {}),
  };
  const due = source.inbound.filter((record) => inPeriod(record.requested_date, period));
  const openDue = due.filter((record) => record.status === 'OPEN');
  const openOverdue = openDue.filter((record) =>
    factsByRef?.get(record.inbound_ref)?.open_overdue ?? (record.requested_date !== null && record.requested_date < period.asOf),
  );
  const facts = source.inbound.flatMap((record) => {
    const assessment = factsByRef?.get(record.inbound_ref);
    if (!assessment) return [];
    return [{ inbound_id: assessment.inbound_id, source_ref: record.inbound_ref, supplier_code: record.supplier_code || null,
      lifecycle: assessment.lifecycle, requested_date: assessment.requested_date,
      original_commitment: assessment.original_commitment, effective_commitment: assessment.effective_commitment,
      closing_date: assessment.closing_date, physical_delivery_status: assessment.time.physical_delivery_status,
      quantity_status: assessment.quantity.status, active_receipt_count: assessment.active_receipt_refs.length,
      active_receipt_refs: assessment.active_receipt_refs.slice(0, 100), data_quality: assessment.data_quality }];
  });
  const eligibleFinal = quantityInbound.filter((record) => record.status === 'FINAL');
  return {
    result: {
      ...result,
      metrics: {
        otd_r: annotateTime(result.metrics.otd_r),
        otd_c: annotateTime(result.metrics.otd_c),
        s_lead: annotateTime(result.metrics.s_lead),
        s_change: withProvenance(changeMetric, visibleChanges.length, period, domainRules),
        quantity_mismatch_rate: withProvenance(
          result.metrics.quantity_mismatch_rate, quantityInbound.length, period, domainRules,
        ),
      },
      s_fill: result.s_fill.map((group) => ({ ...group, ...withProvenance(
        group, (group.eligible_count ?? 0) + group.excluded_count, period, domainRules,
      ), metric: 'S_FILL' as const, eligible_count: group.eligible_count ?? 0 })),
    },
    facts,
    completion_time_basis: timeBasis,
    population: {
      source_count: source.inbound.length, source_coverage: 'UNKNOWN',
      final_as_of_count: source.inbound.filter((record) => record.status === 'FINAL').length,
      open_as_of_count: source.inbound.filter((record) => record.status === 'OPEN').length,
      completion: { anchor: 'PHYSICAL_COMPLETION_DATE', known_in_period_count: timeInbound
        .filter((record) => record.status === 'FINAL' && record.final_arrival_date !== null).length,
        period_unknown_count: source.inbound.filter((record) => record.status === 'FINAL' && record.final_arrival_date === null).length },
      commitment: { anchor: 'COMMITMENT_EVENT_BUSINESS_DATE', visible_change_count: visibleChanges.length,
        valid_history_count: validHistories, history_unavailable_count: validHistories === null ? null
          : source.inbound.length - validHistories },
      quantity: { anchor: 'CLOSING_BUSINESS_DATE', final_in_period_count: eligibleFinal.length,
        missing_fill_identity_count: eligibleFinal.filter(({ supplier_code, material_code, uom }) =>
          !supplier_code || !material_code || !uom).length },
      backlog: { anchor: 'REQUESTED_BUSINESS_DATE', due_cohort_count: due.length,
        open_count: openDue.length, open_overdue_count: openOverdue.length },
    },
  };
}
