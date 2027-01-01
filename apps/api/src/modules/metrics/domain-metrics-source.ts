import { inboundBusinessDate } from '../inbound/inbound-time.js';
import type { Pool } from 'pg';
import type { InboundRecord, SupplierMetricSource } from '../../features/supplier-metrics/index.js';
import { readInboundEvaluation } from '../exception/inbound-evaluation.service.js';
import type { InboundExceptionEvaluation } from '../exception/inbound-exception.js';
import type { InboundMetadata } from '../inbound/inbound-observations.repository.js';

export interface SupplierSourceResult {
  source: SupplierMetricSource;
  fixture_version: string;
  oracle_version: string;
  source_status: 'DB_DOMAIN';
}

export async function loadSupplierSourceFromDb(
  pool: Pool, warehouseId: string, asOf: string, supplierCode?: string,
): Promise<SupplierSourceResult> {
  const { evaluations, inboundMeta } = await readInboundEvaluation(pool, warehouseId, asOf, { supplierCode });
  return supplierSource(evaluations,inboundMeta,warehouseId);
}

export function supplierSource(evaluations: readonly InboundExceptionEvaluation[],inboundMeta: ReadonlyMap<string,InboundMetadata>,
  warehouseId: string): SupplierSourceResult {
  const canonical = new Map<string, (typeof evaluations)[number]['assessment']>();
  const inbound: InboundRecord[] = [];
  const commitments: SupplierMetricSource['commitments'] = [];
  for (const { assessment } of evaluations) {
    const metadata = inboundMeta.get(assessment.inbound_id)!;
    const ref = metadata.source_ref;
    canonical.set(ref, assessment);
    inbound.push({
      inbound_ref: ref, warehouse_id: warehouseId, mode: 'UJI', supplier_code: metadata.supplier_code ?? '',
      material_code: metadata.material_code ?? '', uom: metadata.uom, release_date: assessment.release_date,
      requested_date: assessment.requested_date, expected_quantity: metadata.expected_quantity, status: assessment.lifecycle,
      final_arrival_date: assessment.time.physical_delivery_at ? inboundBusinessDate(assessment.time.physical_delivery_at) : null,
      final_completion_at: assessment.time.physical_delivery_at, source_reference: ref,
    });
    commitments.push(...assessment.eligible_commitment_history.map((event) => ({
      ...event, inbound_ref: ref, source_reference: ref,
    })));
  }
  return {
    source: { data_status: 'UJI', inbound, commitments, receipts: [], canonical },
    fixture_version: 'domain-postgres-0.1',
    oracle_version: 'uji-inbound/3',
    source_status: 'DB_DOMAIN',
  };
}
