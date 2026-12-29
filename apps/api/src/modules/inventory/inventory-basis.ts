import { z } from 'zod';
import { isBusinessDate } from '../../shared/business-time.js';

const key = z.string().trim().min(1).max(128);
const effectiveAt = z.string().datetime().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/)
  .refine((value) => isBusinessDate(value.slice(0, 10)))
  .transform((value) => {
    const [seconds, fraction = ''] = value.slice(0, -1).split('.');
    return seconds + '.' + fraction.padEnd(6, '0') + 'Z';
  });

/** A source declaration for pre-aligned simulated material/on-hand data only. */
export const inventoryBasisSchema = z.object({
  type: z.literal('UJI_ALIGNED_ON_HAND'),
  scenario_ref: key,
  population_ref: key,
  effective_at: effectiveAt,
  revision: key,
  stock_revision: key.optional(),
  supersedes_revision: key.optional(),
  planned_material_codes: z.array(key).min(1).max(10_000).optional()
    .refine((codes) => !codes || new Set(codes).size === codes.length)
    .transform((codes) => codes?.sort()),
}).strict().refine((basis) => basis.revision !== basis.supersedes_revision);

export type InventoryBasis = z.infer<typeof inventoryBasisSchema>;

export function readInventoryBasis(metadata: unknown, kind: string): InventoryBasis | null {
  if (kind !== 'STOCK' && kind !== 'COUNT') return null;
  const value = inventoryBasisSchema.safeParse((metadata as { inventory_basis?: unknown } | null)?.inventory_basis);
  if (!value.success) return null;
  if (kind === 'STOCK') return !value.data.stock_revision && !value.data.planned_material_codes ? value.data : null;
  return value.data.stock_revision ? value.data : null;
}
