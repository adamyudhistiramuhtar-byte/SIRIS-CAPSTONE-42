import { formatQuantity } from '../../shared/quantity.js';
import type { ReconciliationSummary } from '../reconciliation/reconciliation-engine.js';
import type { InventoryEvaluationInput } from './inventory-metric.repository.js';
import { INVENTORY_EVALUATION_VERSION, ratioPercent } from './metric-registry.js';

type RatioCode = 'I_EXACT' | 'I_COVER';
function ratio(metric_code: RatioCode, numerator: number, denominator: number, eligible_cutoffs: number) {
  const value = ratioPercent(BigInt(numerator), BigInt(denominator));
  return { metric_code, value, percent: value, unit: 'PERCENT', numerator, denominator, eligible_cutoffs,
    insufficient_data: value === null, rules_version: INVENTORY_EVALUATION_VERSION };
}

function varianceRollup(summaries: readonly ReconciliationSummary[]) {
  const units = new Map<string, { positive: bigint; negative: bigint; comparable_material_count: number;
    variance_count: number; null_variance_count: number }>();
  for (const summary of summaries) {
    for (const line of summary.by_uom) {
      const unit = units.get(line.uom) ?? {
        positive: 0n, negative: 0n, comparable_material_count: 0, variance_count: 0, null_variance_count: 0,
      };
      if (line.positive !== null && line.negative !== null) {
        unit.positive += BigInt(line.positive.replace('.', ''));
        unit.negative += BigInt(line.negative.replace('.', ''));
      }
      unit.comparable_material_count += line.comparable_material_count;
      unit.variance_count += line.variance_count;
      unit.null_variance_count += line.null_variance_count;
      units.set(line.uom, unit);
    }
  }
  const comparable = summaries.reduce((count, item) => count + item.comparable_material_count, 0);
  const byUom = [...units].sort(([a], [b]) => a.localeCompare(b)).map(([uom, { positive, negative, ...unit }]) => {
    const available = unit.comparable_material_count > 0;
    return { uom, ...unit, signed_net: available ? formatQuantity(positive - negative) : null,
      absolute: available ? formatQuantity(positive + negative) : null,
      positive: available ? formatQuantity(positive) : null, negative: available ? formatQuantity(negative) : null };
  });
  return {
    metric_code: 'I_VAR', value: comparable > 0 ? byUom : null, unit: 'QUANTITY_BY_UOM', rules_version: INVENTORY_EVALUATION_VERSION,
    eligible_count: comparable, insufficient_data: comparable === 0,
    excluded_count: summaries.reduce((count, item) => count + item.null_variance_count, 0),
    by_uom: byUom,
  };
}

export function projectInventoryEvaluation(input: InventoryEvaluationInput) {
  const groups = input.selection.map(({ cutoff_id, status, run, pair }) => {
    const base = { cutoff_id, status, rule_version: run?.rule_version ?? pair?.context.rules_version ?? null,
      latest_run_id: run?.run_id ?? null, history_run_ids: input.runHistory.filter((item) => item.cutoff_id === cutoff_id).map((item) => item.run_id), pair_fingerprint: pair?.pair_fingerprint ?? null,
      stock_batch_id: pair?.context.stock_batch_id ?? null, count_batch_id: pair?.context.count_batch_id ?? null,
      source_revisions: pair ? { stock: pair.context.stock_basis.revision, count: pair.context.count_basis.revision } : null };
    if (!run) return { ...base, i_var: null, exact_cover: null, population: null };
    const summary = run.result_summary;
    const scopedStock = summary.material_count - summary.missing_stock_count - summary.outside_population_count;
    const valid = summary.comparable_material_count;
    const matched = valid - summary.variance_count;
    const declared = run.planned_count !== null;
    return { ...base, i_var: { ...varianceRollup([summary]), run_id: run.run_id, cutoff_id, rule_version: run.rule_version,
      result_summary: summary, details_paged: true,
      items: input.details.variance_items.filter((line) => line.run_id === run.run_id),
      excluded: input.details.excluded_items.filter((line) => line.run_id === run.run_id) },
      exact_cover: {
        i_exact: ratio('I_EXACT', matched, valid, valid > 0 ? 1 : 0),
        i_cover: { ...ratio('I_COVER', declared ? valid : 0, declared ? scopedStock : 0, declared && scopedStock > 0 ? 1 : 0),
          unavailable_reason: !declared ? 'UNKNOWN_PLANNED_POPULATION' : scopedStock === 0 ? 'ZERO_DENOMINATOR' : null },
        counts: { matched, discrepancy: summary.variance_count, valid, nonvalid: summary.null_variance_count,
          snapshot_items: scopedStock },
      },
      population: { planned_count: run.planned_count, counted_count: run.counted_count, uncounted_count: run.uncounted_count,
        missing_observation_count: run.planned_count === null ? null : run.planned_count - run.observed_row_count,
        outside_count_population: summary.outside_population_count, not_comparable_count: summary.not_comparable_count,
        source_coverage: declared ? 'DECLARED_PLANNED_POPULATION' : 'UNKNOWN' },
    };
  });
  const groupRatios = (key: 'i_exact' | 'i_cover') => groups.flatMap((group) => group.exact_cover ? [group.exact_cover[key]] : []);
  const rollup = (key: 'i_exact' | 'i_cover', code: RatioCode) => {
    const ratios = groupRatios(key);
    return ratio(code, ratios.reduce((sum, value) => sum + value.numerator, 0),
      ratios.reduce((sum, value) => sum + value.denominator, 0), ratios.filter((value) => !value.insufficient_data).length);
  };
  const recurring = new Map<string, { material_id: string; uom: string; cutoff_ids: string[] }>();
  const longitudinalCutoffs = new Set<string>();
  const longitudinalMaterials = new Set<string>();
  for (const item of input.longitudinal) {
    if (new Set(item.compared_cutoffs).size < 2) continue;
    for (const id of item.compared_cutoffs) longitudinalCutoffs.add(id);
    longitudinalMaterials.add(item.material_id);
    const actualDiscrepancies = [...new Set(item.discrepancy_cutoffs)].filter((id) => item.compared_cutoffs.includes(id));
    if (actualDiscrepancies.length < 2) continue;
    const key = JSON.stringify([item.material_id, item.uom, [...actualDiscrepancies].sort()]);
    recurring.set(key, { material_id: item.material_id, uom: item.uom, cutoff_ids: actualDiscrepancies.sort() });
  }
  const recurringCount = new Set([...recurring.values()].map((item) => item.material_id)).size;
  const repeatAvailable = longitudinalMaterials.size > 0;
  const summaries = input.selection.flatMap(({ run }) => run ? [run.result_summary] : []);
  const coverage = rollup('i_cover', 'I_COVER');
  const unknownPopulation = groups.filter((group) => group.population?.source_coverage === 'UNKNOWN').length;
  return {
    groups,
    summary: {
      i_var: varianceRollup(summaries),
      i_exact: rollup('i_exact', 'I_EXACT'),
      i_cover: { ...coverage, unknown_population_cutoff_count: unknownPopulation,
        unavailable_reason: coverage.value !== null ? null : unknownPopulation > 0 ? 'UNKNOWN_PLANNED_POPULATION'
          : summaries.length ? 'ZERO_DENOMINATOR' : 'NO_COMMITTED_RUN' },
      i_repeat: { metric_code: 'I_REPEAT', unit: 'COUNT', value: repeatAvailable ? recurringCount : null,
        unavailable_reason: repeatAvailable ? null : 'NO_LONGITUDINAL_COMPARISON',
        count: repeatAvailable ? recurringCount : null, insufficient_data: !repeatAvailable,
        eligible_count: longitudinalMaterials.size, eligible_cutoffs: longitudinalCutoffs.size,
        selected_cutoff_ids: [...longitudinalCutoffs].sort(),
        items: [...recurring.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, 200).map(([, item]) => item),
        item_group_count: recurring.size, rules_version: INVENTORY_EVALUATION_VERSION },
    },
    cutoff_population: {
      considered_count: input.cutoffs.length, selected_count: summaries.length,
      excluded_count: input.selection.length - summaries.length,
      exclusion_reasons: input.selection.reduce<Record<string, number>>((counts, row) => {
        if (row.status !== 'OK') counts[row.status] = (counts[row.status] ?? 0) + 1;
        return counts;
      }, {}),
    },
  };
}
