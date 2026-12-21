import type { Pool } from 'pg';
import { readUjiInboundObservations } from '../inbound/inbound-observations.repository.js';
import { evaluateInboundExceptions } from './inbound-exception.js';

export async function readInboundEvaluation(
  pool: Pool, warehouseId: string, asOf: string, scope?: { supplierCode?: string },
) {
  const { inputs, inboundMeta } = await readUjiInboundObservations(pool, warehouseId, asOf, scope);
  return { inboundMeta, evaluations: evaluateInboundExceptions(inputs) };
}
