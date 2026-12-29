import type { PoolClient } from 'pg';
import type { SupplierMetricSource } from '../../features/supplier-metrics/index.js';
import type { MetricResult } from '../../features/supplier-metrics/types.js';
import { formatQuantity, parseQuantity } from '../../shared/quantity.js';
import { selectInboundOrders, type InboundSearch } from '../inbound/inbound-order-read.js';
import { supplierSource } from '../metrics/domain-metrics-source.js';
import { evaluateSupplierPerformance, type EvaluationPeriod } from '../metrics/supplier-evaluation.js';
import { effectiveKpiPolicy, type PolicyMetric } from './kpi-policy.routes.js';

type Fraction = { num:bigint; den:bigint };
const scale=1_000_000n;
type Evaluated=ReturnType<typeof evaluateSupplierPerformance>['result'];

function exactAggregate(value:string|undefined):bigint|null {
  return value && /^\d+\.\d{6}$/.test(value) ? BigInt(value.replace('.','')) : null;
}
function ratio(metric:MetricResult):Fraction|null {
  return metric.value!==null && Number.isSafeInteger(metric.numerator) && Number.isSafeInteger(metric.denominator) &&
    metric.denominator!==null && metric.denominator>0 ? {num:BigInt(metric.numerator!),den:BigInt(metric.denominator)} : null;
}
function display(value:Fraction) {
  return formatQuantity((value.num*scale*2n+value.den)/(2n*value.den));
}
function bounded(value:Fraction):Fraction {
  return value.num>value.den?{num:1n,den:1n}:value;
}
function compare(a:Fraction,b:Fraction) {
  const difference=a.num*b.den-b.num*a.den;
  return difference>0n?1:difference<0n?-1:0;
}

function valueFor(result:Evaluated,code:PolicyMetric,target:string|null):{metric:MetricResult|null;value:Fraction|null;reason:string|null} {
  if(code==='DEFECT_RATE') return {metric:null,value:null,reason:'APPROVED_QUALITY_SOURCE_REQUIRED'};
  if(code==='S_FILL') {
    const groups=result.s_fill.filter((group)=>group.value!==null);
    if(groups.length!==1) return {metric:null,value:null,reason:groups.length?'INCOMPARABLE_FILL_GROUPS':'NO_ELIGIBLE_DATA'};
    const n=exactAggregate(groups[0].numerator_exact),d=exactAggregate(groups[0].denominator_exact);
    return {metric:groups[0],value:n!==null&&d!==null&&d>0n?bounded({num:n,den:d}):null,
      reason:n!==null&&d!==null&&d>0n?null:'EXACT_FILL_SOURCE_REQUIRED'};
  }
  const values={OTD_R:result.metrics.otd_r,OTD_C:result.metrics.otd_c,QUANTITY_MISMATCH_RATE:result.metrics.quantity_mismatch_rate,
    S_LEAD:result.metrics.s_lead,S_CHANGE:result.metrics.s_change};
  const metric=values[code];
  let value=ratio(metric);
  if(code==='QUANTITY_MISMATCH_RATE'&&value) value={num:value.den-value.num,den:value.den};
  if(code==='S_LEAD') {
    const goal=parseQuantity(target);
    value=goal===null||!value?null:value.num===0n?{num:1n,den:1n}:bounded({num:goal*value.den,den:scale*value.num});
  }
  if(code==='S_CHANGE') {
    const goal=parseQuantity(target);
    const count=metric.value;
    value=goal===null||count===null||!Number.isSafeInteger(count)?null:count===0?{num:1n,den:1n}:bounded({num:goal,den:scale*BigInt(count)});
  }
  return {metric,value,reason:value?null:metric.unavailable_reason ?? 'NO_ELIGIBLE_DATA'};
}

export async function readSupplierAnalytics(client:PoolClient,warehouseId:string,period:EvaluationPeriod,search:InboundSearch) {
  const {evaluations,inboundMeta}=await selectInboundOrders(client,warehouseId,period.asOf,search);
  const loaded=supplierSource(evaluations,inboundMeta,warehouseId);
  const aggregate=evaluateSupplierPerformance(loaded.source,loaded.fixture_version,period,loaded.oracle_version);
  const policy=await effectiveKpiPolicy(client,warehouseId,period.from ?? period.asOf,period.to ?? period.asOf,period.asOf);
  const grouped=new Map<string,SupplierMetricSource['inbound']>();
  for(const record of loaded.source.inbound) if(record.supplier_code) {
    const items=grouped.get(record.supplier_code) ?? [];
    items.push(record);
    grouped.set(record.supplier_code,items);
  }
  const rows=[...grouped].map(([code,inbound])=>{
    const refs=new Set(inbound.map((r)=>r.inbound_ref));
    const perSupplier=evaluateSupplierPerformance({ ...loaded.source,inbound,
      commitments:loaded.source.commitments.filter((c)=>refs.has(c.inbound_ref)),
      canonical:new Map([...(loaded.source.canonical ?? [])].filter(([id])=>refs.has(id))),
    },loaded.fixture_version,period,loaded.oracle_version);
    let total:Fraction={num:0n,den:1n};
    let comparable=!!policy;
    let basis='SUPPLIER_POLICY';
    const components=policy?.components.map((component)=>{
      const {value,metric,reason}=valueFor(perSupplier.result,component.metric_code,component.target);
      const weight=parseQuantity(component.weight) ?? 0n;
      if(!value && weight>0n) comparable=false;
      if(component.metric_code==='S_FILL'&&weight>0n&&value) {
        const group=perSupplier.result.s_fill.find((item)=>item.value!==null)?.group;
        if(group) basis=JSON.stringify([group.material_code,group.uom]);
      }
      const contribution=value?{num:value.num*weight,den:value.den*scale}:null;
      if(contribution) total={num:total.num*contribution.den+contribution.num*total.den,den:total.den*contribution.den};
      return {metric_code:component.metric_code,weight:component.weight,normalized:value?display(value):null,
        contribution:contribution?display(contribution):null,value:metric?.value ?? null,unit:metric?.unit ?? null,
        numerator:metric?.numerator ?? null,denominator:metric?.denominator ?? null,excluded_count:metric?.excluded_count ?? null,reason};
    }) ?? [];
    const target=policy?parseQuantity(policy.target):null;
    const category=policy&&comparable?policy.categories.find((c)=>compare(total,{num:parseQuantity(c.minimum)!,den:scale})>=0&&
      (compare(total,{num:parseQuantity(c.maximum)!,den:scale})<0||parseQuantity(c.maximum)===scale)):null;
    return { supplier_code:code,score:comparable?display(total):null,target:policy?.target ?? null,
      below_target:comparable&&target!==null?compare(total,{num:target,den:scale})<0:null,category:category?.category_code ?? null,
      unavailable_reason:comparable?null:policy?'REQUIRED_COMPONENT_UNAVAILABLE':'NO_APPROVED_POLICY',components,
      source_population:perSupplier.population,policy_version:policy?.version ?? null,rank_basis:comparable?basis:null,exact:comparable?total:null };
  });
  rows.sort((a,b)=>a.exact&&b.exact?compare(b.exact,a.exact)||a.supplier_code.localeCompare(b.supplier_code):
    a.exact?-1:b.exact?1:a.supplier_code.localeCompare(b.supplier_code));
  const cohorts=new Map<string,{previous:Fraction;rank:number;position:number}>();
  const scorecards=rows.map(({exact,...row})=>{
    if(!exact||!row.rank_basis) return {...row,rank:null};
    const cohort=cohorts.get(row.rank_basis);
    const position=(cohort?.position ?? 0)+1;
    const rank=cohort&&compare(exact,cohort.previous)===0?cohort.rank:position;
    cohorts.set(row.rank_basis,{previous:exact,rank,position});
    return {...row,rank};
  });
  return {metrics:aggregate.result.metrics,fill:aggregate.result.s_fill,population:aggregate.population,
    inbound_facts:aggregate.facts,scorecards,policy:policy?{id:policy.id,version:policy.version,
      effective_from:policy.valid_from,effective_to:policy.valid_to,target:policy.target}:null};
}
