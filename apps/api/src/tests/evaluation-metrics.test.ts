import { describe, expect, it } from 'vitest';
import type { SupplierMetricSource, InboundRecord } from '../features/supplier-metrics/types.js';
import { assessInbound, type InboundExceptionInput } from '../modules/inbound/inbound-assessment.js';
import { evaluateSupplierPerformance } from '../modules/metrics/supplier-evaluation.js';
import { projectInventoryEvaluation } from '../modules/metrics/inventory-evaluation.js';
import type { InventoryEvaluationInput } from '../modules/metrics/inventory-metric.repository.js';
import { metricDefinitions } from '../modules/metrics/metric-registry.js';
import { reconcile } from '../modules/reconciliation/reconciliation-engine.js';

const date = '2026-12-13';
const validClosing = {
  event_ref: 'CLOSE', received_at: '2026-12-13T08:00:00+07:00', received_quantity: '0', uom: 'KG',
  is_closing: true, closing_reference: 'CLOSE-UJI',
};
const observed = {
  event_ref: 'RECEIPT', received_at: '2026-12-12T10:00:00+07:00', received_quantity: '8', uom: 'KG',
  is_closing: false, closing_reference: null,
};
const corrected = { ...observed, event_ref: 'CORRECTION', received_quantity: '10',
  supersedes_event_ref: observed.event_ref, correction_event_at: '2026-12-13T00:30:00+07:00' };
const input: InboundExceptionInput = {
  inbound_id: 'INBOUND', as_of: date, requested_date: '2026-12-12',
  expected_quantity: '10', expected_uom: 'KG', supplier_id: 'supplier', material_id: 'material',
  receiving_events: [observed, corrected, validClosing],
  commitment_events: [
    { event_ref: 'ORIGINAL', event_type: 'INITIAL', promised_date: '2026-12-12', event_at: '2026-12-11T00:30:00+07:00' },
    { event_ref: 'EFFECTIVE', event_type: 'CHANGE', promised_date: '2026-12-14', event_at: '2026-12-13T00:30:00+07:00' },
    { event_ref: 'FUTURE', event_type: 'CHANGE', promised_date: '2026-12-15', event_at: '2026-12-14T00:00:00+07:00' },
  ],
};
function sourceFrom(...inputs: InboundExceptionInput[]): SupplierMetricSource {
  const source: SupplierMetricSource = { inbound: [], commitments: [], receipts: [], data_status: 'UJI', canonical: new Map() };
  const canonical = new Map<string, ReturnType<typeof assessInbound>>();
  for (const entry of inputs) {
    const fact = assessInbound(entry);
    canonical.set(entry.inbound_id, fact);
    source.inbound.push({
      inbound_ref: entry.inbound_id, warehouse_id: 'wh', mode: 'UJI', supplier_code: 'SUP', material_code: 'MAT',
      uom: 'KG', expected_quantity: entry.expected_quantity, requested_date: fact.requested_date, release_date: fact.release_date,
      status: fact.lifecycle, final_arrival_date: null, final_completion_at: null, source_reference: entry.inbound_id,
    });
    source.commitments.push(...fact.eligible_commitment_history.map((event) => ({
      ...event, inbound_ref: entry.inbound_id, source_reference: entry.inbound_id,
    })));
  }
  return { ...source, canonical };
}

describe('metrik supplier dari fakta inbound kanonik', () => {
  it('menghitung koreksi 8→10 satu kali, menjaga janji asli dan tidak mengklaim OTD fisik', () => {
    const output = evaluateSupplierPerformance(sourceFrom(input), 'test', { from: date, asOf: date }, 'uji-inbound/3');
    expect(output.facts[0]).toMatchObject({ requested_date: '2026-12-12', original_commitment: { event_ref: 'ORIGINAL' },
      effective_commitment: { event_ref: 'EFFECTIVE' }, physical_delivery_status: 'UNKNOWN', quantity_status: 'MATCH' });
    expect(output.result.metrics).toMatchObject({
      otd_r: { value: null, denominator: 0, insufficient_data: true, time_basis: 'UNAVAILABLE' },
      otd_c: { value: null, denominator: 0, insufficient_data: true },
      s_lead: { value: null, exclusion_reasons: expect.arrayContaining([{ reason: 'MISSING_RELEASE_DATE', count: 1 }]) },
      quantity_mismatch_rate: { value: 0, numerator: 0, denominator: 1 }, s_change: { value: 1, numerator: null, denominator: null },
    });
    expect(output.result.s_fill[0]).toMatchObject({ value: 100, numerator_exact: '10.000000', denominator_exact: '10.000000', overdelivery_count: 0 });
    expect(output.result.metrics.s_change.source_refs).toEqual(['EFFECTIVE']);
  });

  it('mengecualikan UOM yang berbeda, saldo expected nol dan closing tanpa receipt dari denominator', () => {
    const results = evaluateSupplierPerformance(sourceFrom(
      { ...input, inbound_id: 'Over', receiving_events: [{ ...observed, received_quantity: '15' }, validClosing] },
      { ...input, inbound_id: 'Wrong', receiving_events: [{ ...observed, uom: 'PCS' }, validClosing], commitment_events: [] },
      { ...input, inbound_id: 'Zero', expected_quantity: '0', receiving_events: [observed, validClosing] },
      { ...input, inbound_id: 'Marker', receiving_events: [validClosing] },
    ), 'test', { asOf: date }, 'uji-inbound/3');
    const metrics = results.result.metrics;
    expect(metrics.quantity_mismatch_rate).toMatchObject({ value: 100, numerator: 1, denominator: 1,
      exclusion_reasons: expect.arrayContaining([{ reason: 'UOM_NOT_COMPARABLE', count: 1 },
        { reason: 'ZERO_EXPECTED_QUANTITY', count: 1 }, { reason: 'NO_RECEIPTS', count: 1 }]) });
    expect(metrics.otd_c.exclusion_reasons).toContainEqual({ reason: 'NO_COMMITMENT', count: 1 });
    expect(results.result.s_fill[0]).toMatchObject({ value: 100, overdelivery_count: 1, excluded_count: 3 });
    const empty = evaluateSupplierPerformance(sourceFrom(), 'test', { asOf: date }, 'uji-inbound/3');
    expect(empty.result.metrics.s_change).toMatchObject({ value: null, insufficient_data: true });
    expect(empty.result.metrics.quantity_mismatch_rate).toMatchObject({ value: null, denominator: 0, insufficient_data: true });
    const unknown = evaluateSupplierPerformance(sourceFrom({ ...input, commitment_events: [] }),
      'test', { asOf: date }, 'uji-inbound/3');
    expect(unknown.result.metrics.s_change).toMatchObject({ value: null, insufficient_data: true, unavailable_reason: 'NO_VALID_COMMITMENT_HISTORY' });
  });

  it('mengungkap delapan backlog ketika fixture bertanggal completion sah menghasilkan OTD 2/2', () => {
    const base: InboundRecord = {
      inbound_ref: 'base', warehouse_id: 'wh', mode: 'UJI', supplier_code: 'SUP', material_code: 'MAT',
      uom: 'KG', requested_date: '2026-12-12', expected_quantity: '10', release_date: null,
      status: 'FINAL', final_arrival_date: '2026-12-12', final_completion_at: '2026-12-12T00:30:00+07:00', source_reference: 'fixture',
    };
    const inbound = Array.from({ length: 10 }, (_, i): InboundRecord => i < 2
      ? { ...base, inbound_ref: String(i) }
      : { ...base, inbound_ref: String(i), status: 'OPEN', final_arrival_date: null, final_completion_at: null });
    const output = evaluateSupplierPerformance({ data_status: 'UJI', inbound, receipts: [], commitments: [] },
      'fixture', { asOf: date }, 'fixture-rules');
    expect(output.result.metrics.otd_r).toMatchObject({ value: 100, denominator: 2, numerator: 2, time_basis: 'SYNTHETIC_FIXTURE' });
    expect(output.population.backlog).toMatchObject({ due_cohort_count: 10, open_overdue_count: 8 });
  });
});

function inventoryInput(): InventoryEvaluationInput {
  const context = { warehouse_id: 'wh', mode: 'UJI' as const, cutoff_id: 'c1' };
  const stock = { context, lines: [{ id: 's1', material_id: 'a', uom: 'KG', system_quantity: '100' },
    { id: 's2', material_id: 'b', uom: 'KG', system_quantity: '100' },
    { id: 's3', material_id: 'c', uom: 'PCS', system_quantity: '10' },
    { id: 's4', material_id: 'd', uom: 'L', system_quantity: '1' }] };
  const count = { context, lines: [{ id: 'c1', material_id: 'a', uom: 'KG', is_counted: true, physical_quantity: '105' },
    { id: 'c2', material_id: 'b', uom: 'KG', is_counted: true, physical_quantity: '95' },
    { id: 'c3', material_id: 'c', uom: 'PCS', is_counted: true, physical_quantity: '0' },
    { id: 'c4', material_id: 'd', uom: 'L', is_counted: false, physical_quantity: null }] };
  const result = reconcile({ stock, count, planned_material_ids: ['a','b','c','d'] });
  if (!result.ok) throw Error(result.code);
  return { cutoffs: [{ cutoff_id: 'c1', cutoff_date: date, cutoff_time: '08:00:00', cutoff_status: 'SIMULATED' }],
    selection: [{ cutoff_id: 'c1', status: 'OK', run: { run_id: 'r1', cutoff_id: 'c1', planned_count: 4,
      counted_count: 3, observed_row_count: 4, uncounted_count: 1, rule_version: result.rule_version,
      created_at: date, commit_order: '1', result_summary: result.summary } }],
    runHistory: [], longitudinal: [], historyTotal: 0,
    details: { total: 3, excluded_total: 1, variance_items: [], excluded_items: [] } };
}

describe('metrik persediaan dari run rekonsiliasi', () => {
  it('menjaga net 0 dan magnitudo 10, memisahkan PCS, serta memakai denominator yang berbeda', () => {
    const model = projectInventoryEvaluation(inventoryInput());
    expect(model.summary.i_var).toMatchObject({ eligible_count: 3, excluded_count: 1, by_uom: [
      { uom: 'KG', signed_net: '0.000000', absolute: '10.000000', variance_count: 2 },
      { uom: 'L', signed_net: null, absolute: null },
      { uom: 'PCS', signed_net: '-10.000000' },
    ] });
    expect(model.summary.i_exact).toMatchObject({ value: 0, numerator: 0, denominator: 3 });
    expect(model.summary.i_cover).toMatchObject({ value: 75, numerator: 3, denominator: 4 });
  });

  it('menahan coverage tanpa populasi dan repeat untuk duplikat cutoff atau UOM yang tidak sebanding', () => {
    const input = inventoryInput();
    input.selection[0].run!.planned_count = null;
    input.longitudinal = [
      { material_id: 'a', uom: 'KG', compared_cutoffs: ['c1', 'c1'], discrepancy_cutoffs: ['c1','c1'] },
      { material_id: 'a', uom: 'PCS', compared_cutoffs: ['c2'], discrepancy_cutoffs: ['c2'] },
    ];
    const projected = projectInventoryEvaluation(input);
    expect(projected.summary.i_cover).toMatchObject({ value: null, unknown_population_cutoff_count: 1, insufficient_data: true });
    expect(projected.summary.i_repeat).toMatchObject({ value: null, insufficient_data: true, eligible_cutoffs: 0 });
    input.longitudinal.push({ material_id: 'a', uom: 'KG', compared_cutoffs: ['c1','c3'], discrepancy_cutoffs: ['c1','c3'] });
    expect(projectInventoryEvaluation(input).summary.i_repeat).toMatchObject({ value: 1, selected_cutoff_ids: ['c1','c3'],
      items: [{ material_id: 'a', uom: 'KG', cutoff_ids: ['c1','c3'] }] });
  });

  it('menandai ketiadaan perbandingan valid dan menyediakan definisi sepuluh metrik', () => {
    const input = inventoryInput();
    input.selection = [{ cutoff_id: 'c1', status: 'AMBIGUOUS_PAIR' }];
    expect(projectInventoryEvaluation(input)).toMatchObject({
      cutoff_population: { excluded_count: 1, exclusion_reasons: { AMBIGUOUS_PAIR: 1 } },
      summary: { i_var: { insufficient_data: true, by_uom: [] },
        i_exact: { value: null, insufficient_data: true }, i_repeat: { value: null, insufficient_data: true } },
    });
    expect(metricDefinitions('supplier')).toHaveLength(6);
    expect(metricDefinitions('inventory')).toHaveLength(4);
  });
});
