import { inboundInstantMicros } from '../inbound/inbound-time.js';
import { z } from 'zod';
import { isBusinessDate } from '../../shared/business-time.js';
import { parseQuantity } from '../../shared/quantity.js';
import { sourceReference } from '../../shared/identifiers.js';

export const sourceKey = sourceReference;
export const sourceUom = z.string().min(1).max(32).refine((value) => value.trim().length > 0);
// Representasi desimal persis; tidak melewati Number, tidak menebak locale/UOM.
export const sourceDecimal = z.string().refine((value) => !/^-?0[0-9]/.test(value) && parseQuantity(value) !== null);
const nonnegative = sourceDecimal.refine((v) => !v.startsWith('-'));
const date = z.string().refine(isBusinessDate);
export const sourceInstant = z.string().datetime({ offset: true }).refine((value) => inboundInstantMicros(value) !== null);
const receiptInspection = z.object({
  inspection_ref: sourceKey, evidence_ref: sourceKey, inspected_at: sourceInstant,
  inspected_quantity: nonnegative, good_quantity: nonnegative, damaged_quantity: nonnegative,
}).strict();
export const normalizedRowShapes = {
  EXPECTED: z.object({ source_ref: sourceKey, material_code: sourceKey, supplier_code: sourceKey, uom: sourceUom,
    requested_date: date, expected_quantity: nonnegative, release_date: date.nullable().optional(),
    order_date: date.nullable().optional(), po_ref: sourceKey.nullable().optional(), line_ref: sourceKey.nullable().optional(),
  }).strict(),
  COMMITMENT: z.object({ inbound_source_ref: sourceKey, event_ref: sourceKey, event_type: z.enum(['INITIAL', 'CHANGE']),
    promised_date: date, event_at: sourceInstant }).strict(),
  RECEIVING: z.object({ inbound_source_ref: sourceKey, event_ref: sourceKey, received_quantity: nonnegative, uom: sourceUom,
    physical_delivery_ref: sourceKey.nullable().optional(),
    received_at: sourceInstant, is_closing: z.boolean(), closing_reference: sourceKey.nullable(),
    supersedes_event_ref: sourceKey.nullable().optional(), correction_event_at: sourceInstant.nullable().optional(),
    inspection: receiptInspection.optional() }).strict(),
  STOCK: z.object({ material_code: sourceKey, uom: sourceUom, system_quantity: sourceDecimal, available_quantity: sourceDecimal.nullable().optional() }).strict(),
  COUNT: z.object({ material_code: sourceKey, uom: sourceUom, is_counted: z.boolean(), physical_quantity: nonnegative.nullable() }).strict(),
};
export const normalizedRowSchemas = {
  ...normalizedRowShapes,
  RECEIVING: normalizedRowShapes.RECEIVING.superRefine((row, context) => {
    if (row.is_closing && !row.closing_reference) {
      context.addIssue({ code: 'custom', path: ['closing_reference'], message: 'Referensi final wajib tersedia.' });
    }
    if (row.physical_delivery_ref && (!row.is_closing || row.supersedes_event_ref || row.correction_event_at ||
        parseQuantity(row.received_quantity) === 0n)) {
      context.addIssue({ code: 'custom', path: ['physical_delivery_ref'],
        message: 'Bukti kedatangan fisik hanya berlaku pada penerimaan final dengan jumlah positif.' });
    }
    if (!row.inspection) return;
    const inspected = parseQuantity(row.inspection.inspected_quantity);
    const good = parseQuantity(row.inspection.good_quantity);
    const damaged = parseQuantity(row.inspection.damaged_quantity);
    const received = parseQuantity(row.received_quantity);
    const at = inboundInstantMicros(row.inspection.inspected_at);
    const receiptAt = inboundInstantMicros(row.received_at);
    if (row.supersedes_event_ref || inspected === null || good === null || damaged === null || received === null ||
        inspected <= 0n || inspected > received || good + damaged !== inspected || at === null || receiptAt === null || at < receiptAt) {
      context.addIssue({ code: 'custom', path: ['inspection'], message: 'Inspeksi harus sesuai penerimaan fisik dan bukti sumber.' });
    }
  }),
  COUNT: normalizedRowShapes.COUNT.refine((row) => row.is_counted
    ? row.physical_quantity !== null : row.physical_quantity === null),
};
