import type { PoolClient } from 'pg';
import { z } from 'zod';
import { isBusinessDate, jakartaBusinessDate } from '../../shared/business-time.js';
import { uuid } from '../../shared/identifiers.js';
import { inboundSearch, validInboundRanges } from '../inbound/inbound-order-read.js';
import { projectInventoryEvaluation } from '../metrics/inventory-evaluation.js';
import { readInventoryEvaluationInTransaction } from '../metrics/inventory-metric.repository.js';
import { metricDefinitions } from '../metrics/metric-registry.js';
import type { EvaluationPeriod } from '../metrics/supplier-evaluation.js';
import { RECONCILIATION_RULE_VERSION } from '../reconciliation/reconciliation-engine.js';
import { scopeQuery } from '../supplier-workflow/workflow.js';
import { readSupplierAnalytics } from './scorecard.js';

const date=z.string().length(10).refine(isBusinessDate);
export const periodFields={as_of:date.optional(),from:date.optional(),to:date.optional()};
export const analyticsScope=scopeQuery.merge(inboundSearch).extend({...periodFields,cutoff_id:uuid.optional()});
export type AnalyticsScope=z.infer<typeof analyticsScope>;

export function validAnalytics(input:AnalyticsScope) {
  const asOf=input.as_of ?? jakartaBusinessDate(new Date());
  return (!input.from || input.from<=(input.to ?? asOf)) && (!input.to||input.to<=asOf) && validInboundRanges(input);
}

export function periodOf(raw:Pick<AnalyticsScope,'as_of'|'from'|'to'>):EvaluationPeriod {
  const asOf=raw.as_of ?? jakartaBusinessDate(new Date());
  const to=raw.to ?? asOf;
  return {from:raw.from ?? to,to,asOf};
}

export async function inventoryAnalytics(client:PoolClient,warehouseId:string,period:EvaluationPeriod,cutoffId?:string) {
  const facts=await readInventoryEvaluationInTransaction(client,{warehouseId,period,ruleVersion:RECONCILIATION_RULE_VERSION,
    cutoffIds:cutoffId?[cutoffId]:undefined,limit:100,offset:0});
  return {...projectInventoryEvaluation(facts),definitions:metricDefinitions('inventory')};
}

export async function supplierAnalytics(client:PoolClient,query:AnalyticsScope,period:EvaluationPeriod) {
  return {...await readSupplierAnalytics(client,query.warehouse_id,period,inboundSearch.parse(query)),definitions:metricDefinitions('supplier')};
}

export const conditionalMetrics=[
  {metric_code:'STOCKOUT_RATE',value:null,reason:'SOURCE_REQUIRED',prerequisite:'Definisi stockout dan populasi SKU aktif yang disahkan.'},
  {metric_code:'RETURN_RATE',value:null,reason:'SOURCE_REQUIRED',prerequisite:'Cakupan retur dan denominator total penerimaan yang terverifikasi.'},
  {metric_code:'BACKORDER_RATE',value:null,reason:'SOURCE_REQUIRED',prerequisite:'Status backorder resmi dan basis permintaan eligible.'},
  {metric_code:'DAYS_OF_SUPPLY',value:null,reason:'SOURCE_REQUIRED',prerequisite:'Konsumsi harian dan basis persediaan yang sebanding.'},
  {metric_code:'INVENTORY_COST',value:null,reason:'SOURCE_REQUIRED',prerequisite:'Sumber biaya dan penilaian stok yang berwenang.'},
  {metric_code:'SUPPLIER_AVAILABILITY',value:null,reason:'SOURCE_REQUIRED',prerequisite:'Riwayat ketersediaan dan definisi populasi supplier.'},
  {metric_code:'DEFECT_RATE',value:null,reason:'SOURCE_REQUIRED',prerequisite:'Cakupan inspeksi dan denominator defect yang disahkan.'},
  {metric_code:'WO_RISK',value:null,reason:'SOURCE_REQUIRED',prerequisite:'Tautan WO, jadwal berlaku, kebutuhan dan definisi risiko terverifikasi.'},
] as const;
