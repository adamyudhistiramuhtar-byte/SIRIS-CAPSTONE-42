import { z } from 'zod';
import { normalizedRowShapes, sourceDecimal, sourceInstant, sourceKey, sourceUom } from './normalized-row-schemas.js';

export const stockEvidenceComponents = ['movement', 'master', 'wo'] as const;
export const stockSupportShapes = {
  movement: z.object({
    material_code: sourceKey, uom: sourceUom, movement_ref: sourceKey, occurred_at: sourceInstant, quantity: sourceDecimal,
    direction: z.enum(['IN', 'OUT']).optional(),
  }).strict(),
  master: z.object({ material_code: sourceKey, uom: sourceUom }).strict(),
  wo: z.object({ material_code: sourceKey, uom: sourceUom, work_order_ref: sourceKey,
    required_quantity: sourceDecimal.refine((value) => !value.startsWith('-')).optional(),
    inbound_source_ref: sourceKey.optional(),
  }).strict().refine((row) => row.inbound_source_ref === undefined || row.required_quantity !== undefined),
  layout: z.object({
    row_type: z.enum(['CONTINUATION', 'SUBTOTAL']),
    balance_row_number: z.number().int().positive(),
  }).strict(),
};

export type StockSupportComponent = keyof typeof stockSupportShapes;

export function isStockSupport(component: string): component is StockSupportComponent {
  return Object.hasOwn(stockSupportShapes, component);
}

export function stockRowShape(component: string) {
  if (isStockSupport(component)) return stockSupportShapes[component];
  // Legacy internal fixtures may omit the component and resolve to file.
  if (component === 'balance' || component === 'file') return normalizedRowShapes.STOCK;
  return undefined;
}
