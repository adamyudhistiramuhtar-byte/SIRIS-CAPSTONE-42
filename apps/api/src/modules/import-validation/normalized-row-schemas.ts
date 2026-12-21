import { inboundInstantMicros } from '../inbound/inbound-time.js';
import { z } from 'zod';
import { isBusinessDate } from '../../shared/business-time.js';
import { parseQuantity } from '../../shared/quantity.js';

const text = z.string().min(1).max(128).refine((value) => value.trim().length > 0);
const uom = z.string().min(1).max(32).refine((value) => value.trim().length > 0);
// Representasi desimal persis; tidak melewati Number, tidak menebak locale/UOM.
const decimal = z.string().refine((value) => !/^-?0[0-9]/.test(value) && parseQuantity(value) !== null);
const nonnegative = decimal.refine((v) => !v.startsWith('-'));
const date = z.string().refine(isBusinessDate);
const instant = z.string().datetime({ offset: true }).refine((value) => inboundInstantMicros(value) !== null);
export const normalizedRowShapes = {
  EXPECTED: z.object({ source_ref: text, material_code: text, supplier_code: text, uom,
    requested_date: date, expected_quantity: nonnegative, release_date: date.nullable().optional() }).strict(),
  COMMITMENT: z.object({ inbound_source_ref: text, event_ref: text, event_type: z.enum(['INITIAL', 'CHANGE']),
    promised_date: date, event_at: instant }).strict(),
  RECEIVING: z.object({ inbound_source_ref: text, event_ref: text, received_quantity: nonnegative, uom,
    received_at: instant, is_closing: z.boolean(), closing_reference: text.nullable(),
    supersedes_event_ref: text.nullable().optional(), correction_event_at: instant.nullable().optional() }).strict(),
  STOCK: z.object({ material_code: text, uom, system_quantity: decimal, available_quantity: decimal.nullable().optional() }).strict(),
  COUNT: z.object({ material_code: text, uom, is_counted: z.boolean(), physical_quantity: nonnegative.nullable() }).strict(),
};
export const normalizedRowSchemas = {
  ...normalizedRowShapes,
  RECEIVING: normalizedRowShapes.RECEIVING.refine((row) => !row.is_closing || !!row.closing_reference),
  COUNT: normalizedRowShapes.COUNT.refine((row) => row.is_counted
    ? row.physical_quantity !== null : row.physical_quantity === null),
};
