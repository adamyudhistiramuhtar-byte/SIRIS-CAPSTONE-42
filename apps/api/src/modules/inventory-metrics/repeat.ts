/**
 * I-REPEAT — selisih berulang (SRS-32, UC-14). Fungsi murni.
 *
 * Definisi: jumlah material berbeda yang memiliki status DISCREPANCY pada minimal
 * dua cutoff berbeda dalam rentang yang diminta. Setiap cutoff memakai latest
 * committed run; material yang hanya muncul sekali tidak dihitung.
 */
import type { IVarRunResult } from './i-var.js';

export interface RepeatItem {
  material_id: string;
  cutoff_ids: string[];
}

export interface RepeatResult {
  count: number;
  items: RepeatItem[];
  /** True bila kurang dari dua cutoff yang valid; nilai 0 dengan penanda, bukan 0% semantik. */
  insufficient_data: boolean;
  /** Jumlah cutoff eligible (yang memiliki latest run valid) dalam rentang. */
  eligible_cutoffs: number;
  /** Cutoff yang diperiksa, urut menaik. */
  selected_cutoff_ids: string[];
}

/** Mendeteksi material dengan i_var != 0 (DISCREPANCY) per cutoff. */
function discrepancyMaterials(runResult: IVarRunResult | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!runResult) return map;
  for (const item of runResult.items) {
    // DISCREPANCY iff i_var != 0 (aturan i-var.ts).
    if (item.i_var !== '0.000000') map.set(item.material_id, item.i_var);
  }
  return map;
}

export function computeRepeat(groupResults: readonly { cutoff_id: string; i_var: IVarRunResult | null }[]): RepeatResult {
  const cutoffs = groupResults.filter((group) => group.i_var !== null);
  const selectedCutoffIds = cutoffs.map((group) => group.cutoff_id).sort();
  if (cutoffs.length < 2) {
    return {
      count: 0,
      items: [],
      insufficient_data: true,
      eligible_cutoffs: cutoffs.length,
      selected_cutoff_ids: selectedCutoffIds,
    };
  }
  const byMaterial = new Map<string, Set<string>>();
  for (const group of cutoffs) {
    const materials = discrepancyMaterials(group.i_var!);
    for (const materialId of materials.keys()) {
      const set = byMaterial.get(materialId) ?? new Set<string>();
      set.add(group.cutoff_id);
      byMaterial.set(materialId, set);
    }
  }
  const items = [...byMaterial.entries()]
    .filter(([, cutoffs]) => cutoffs.size >= 2)
    .map(([material_id, cutoffs]) => ({ material_id, cutoff_ids: [...cutoffs].sort() }));
  items.sort((a, b) => (a.material_id < b.material_id ? -1 : a.material_id > b.material_id ? 1 : 0));
  return { count: items.length, items, insufficient_data: false, eligible_cutoffs: cutoffs.length, selected_cutoff_ids: selectedCutoffIds };
}
