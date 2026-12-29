import { Router, type RequestHandler } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { KpiPolicyGovernanceDto } from '@siris/contracts';
import { requireExpectedVersion } from '../../domain/rules/version.js';
import { requireDistinctDecisionActor } from '../../domain/rules/workflow-access.js';
import { AppError, NotFoundError } from '../../errors/app-error.js';
import { BUSINESS_TIME_ZONE, isBusinessDate } from '../../shared/business-time.js';
import { sourceReference, uuid } from '../../shared/identifiers.js';
import { parseQuantity } from '../../shared/quantity.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import { sourceDecimal } from '../import-validation/normalized-row-schemas.js';
import { SUPPLIER_EVALUATION_VERSION } from '../metrics/metric-registry.js';
import { access, mutateWorkflow, parseInput, readWorkflow, reason, requireState, scopeQuery, version } from '../supplier-workflow/workflow.js';

export const policyMetrics = ['OTD_R','OTD_C','QUANTITY_MISMATCH_RATE','S_FILL','S_LEAD','S_CHANGE','DEFECT_RATE'] as const;
export type PolicyMetric = (typeof policyMetrics)[number];
const day=z.string().length(10).refine(isBusinessDate);
const fraction=sourceDecimal.refine((value)=>!value.startsWith('-')&&(parseQuantity(value) ?? 1_000_001n)<=1_000_000n);
const component=z.object({ metric_code:z.enum(policyMetrics),weight:fraction,target:sourceDecimal.optional() }).strict()
  .refine((c)=>{
    const value=parseQuantity(c.target);
    if (c.metric_code==='S_LEAD') return value!==null && value>0n;
    if (c.metric_code==='S_CHANGE') return value!==null && value>=0n && value%1_000_000n===0n;
    return c.target===undefined;
  });
const category=z.object({ code:sourceReference.pipe(z.string().max(32)),minimum:fraction,maximum:fraction }).strict();
const proposal=z.object({ valid_from:day,valid_to:day,target:fraction,proposal_reason:reason,components:z.array(component).min(1).max(policyMetrics.length),
  categories:z.array(category).min(1).max(12) }).strict().refine((input)=>{
  if (input.valid_from>input.valid_to || new Set(input.components.map((c)=>c.metric_code)).size!==input.components.length ||
      new Set(input.categories.map((c)=>c.code)).size!==input.categories.length ||
      input.components.reduce((sum,c)=>sum+parseQuantity(c.weight)!,0n)!==1_000_000n) return false;
  const ascending=input.categories.map((c)=>[parseQuantity(c.minimum)!,parseQuantity(c.maximum)!] as const)
    .sort(([a],[b])=>a<b?-1:a>b?1:0);
  return ascending[0][0]===0n && ascending.at(-1)?.[1]===1_000_000n && ascending.every(([min,max],i)=>min<max&&
    (i===0||ascending[i-1][1]===min));
});

interface PolicyRow extends KpiPolicyGovernanceDto { target:string;valid_from:string;valid_to:string }
const fields=`p.id::text,p.version,p.warehouse_id::text,p.maker_id::text,d.checker_id::text,d.decision,p.target_score::text AS target,
  p.proposal_reason,d.reason AS decision_reason,
  to_char(p.proposed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS proposed_at,
  (p.effective_from AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date::text AS valid_from,
  ((p.effective_until AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date-1)::text AS valid_to,
  to_char(d.decided_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS decided_at`;
const base=`FROM supplier_kpi_policies p LEFT JOIN supplier_kpi_policy_decisions d ON d.warehouse_id=p.warehouse_id
  AND d.mode=p.mode AND d.policy_version=p.version`;

async function readPolicy(client:PoolClient,warehouseId:string,id:string,lock=false) {
  const {rows:[policy]}=await client.query<PolicyRow>(`SELECT ${fields} ${base}
    WHERE p.id=$1 AND p.warehouse_id=$2 AND p.mode='UJI' ${lock?'FOR UPDATE OF p':''}`,[id,warehouseId]);
  if (!policy) throw new NotFoundError('Kebijakan KPI UJI tidak ditemukan.');
  return policy;
}

async function definitions(client:PoolClient,warehouseId:string,number:number) {
  const {rows:components}=await client.query<{metric_code:PolicyMetric;weight:string;target:string|null;rule_version:string}>(
    `SELECT c.metric_code,r.weight::text,r.target::text,r.rule_version FROM supplier_kpi_policy_components c
     JOIN analytics_config_revisions r ON r.warehouse_id=c.warehouse_id AND r.mode=c.mode AND r.metric_code=c.metric_code
       AND r.revision=c.config_revision WHERE c.warehouse_id=$1 AND c.mode='UJI' AND c.policy_version=$2 ORDER BY c.metric_code`,[warehouseId,number]);
  const {rows:categories}=await client.query<{category_code:string;minimum:string;maximum:string}>(
    `SELECT category_code,minimum_score::text AS minimum,maximum_score::text AS maximum FROM supplier_kpi_policy_categories
     WHERE warehouse_id=$1 AND mode='UJI' AND policy_version=$2 ORDER BY minimum_score,category_code`,[warehouseId,number]);
  return {components,categories};
}

export async function effectiveKpiPolicy(client:PoolClient,warehouseId:string,from:string,to:string,asOf:string) {
  const {rows:[policy]}=await client.query<PolicyRow>(`SELECT ${fields} ${base} WHERE p.warehouse_id=$1 AND p.mode='UJI'
    AND d.decision='APPROVED' AND d.decided_at<(($4::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')
    AND p.effective_from<=($2::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')
    AND p.effective_until>=(($3::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}') ORDER BY p.version DESC LIMIT 1`,
    [warehouseId,from,to,asOf]);
  return policy?{...policy,...await definitions(client,warehouseId,policy.version)}:null;
}

export function createKpiPolicyRouter(deps:{getPool:()=>Pool;authenticate:RequestHandler;csrf:RequestHandler}) {
  const router=Router();
  router.get('/management/kpi-policies',deps.authenticate,async (req,res,next)=>{
    try {
      const q=parseInput(scopeQuery.extend({before_version:version.optional(),limit:z.coerce.number().int().min(1).max(100).default(25)}).strict(),req.query);
      const data=await readWorkflow(deps.getPool(),req,['MANAGEMENT'],async (client,ctx)=>{
        const {rows}=await client.query<PolicyRow>(`SELECT ${fields} ${base} WHERE p.warehouse_id=$1 AND p.mode='UJI'
          AND ($2::int IS NULL OR p.version<$2) ORDER BY p.version DESC LIMIT $3`,[ctx.warehouseId,q.before_version ?? null,q.limit+1]);
        const items=rows.slice(0,q.limit);
        return {items,next_version:rows.length>q.limit?items.at(-1)?.version ?? null:null};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    } catch(error){next(error);}
  });

  router.get('/management/kpi-policies/:id',deps.authenticate,async (req,res,next)=>{
    try {
      const id=parseInput(uuid,req.params.id);
      const data=await readWorkflow(deps.getPool(),req,['MANAGEMENT'],async (client,ctx)=>{
        const p=await readPolicy(client,ctx.warehouseId,id);
        return {...p,...await definitions(client,ctx.warehouseId,p.version)};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    } catch(error){next(error);}
  });

  router.post('/management/kpi-policies',deps.authenticate,deps.csrf,async (req,res,next)=>{
    try {
      const input=parseInput(proposal,req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'kpi.propose',[hashImportValue(input)],access('kpi.config.propose'),async (client,ctx)=>{
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`supplier-kpi:${ctx.warehouseId}`]);
        const {rows:[created]}=await client.query<{id:string;version:number}>(`INSERT INTO supplier_kpi_policies(warehouse_id,mode,version,
          maker_id,effective_from,effective_until,target_score,proposal_reason)
          VALUES ($1,'UJI',(SELECT COALESCE(max(version),0)+1 FROM supplier_kpi_policies WHERE warehouse_id=$1 AND mode='UJI'),$2,
            ($3::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'),(($4::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'),$5,$6)
          RETURNING id::text,version`,[ctx.warehouseId,ctx.actor.accountId,input.valid_from,input.valid_to,input.target,input.proposal_reason]);
        for(const c of input.components) {
          const {rows:[r]}=await client.query<{revision:number}>(`INSERT INTO analytics_config_revisions(warehouse_id,mode,metric_code,
            revision,rule_version,weight,target,target_uom,effective_at,created_by)
            VALUES($1::uuid,'UJI',$2::varchar,(SELECT COALESCE(max(revision),0)+1 FROM analytics_config_revisions
                   WHERE warehouse_id=$1::uuid AND mode='UJI' AND metric_code=$2::varchar),
                   $3,$4,$5,$6,($7::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'),$8) RETURNING revision`,
            [ctx.warehouseId,c.metric_code,SUPPLIER_EVALUATION_VERSION,c.weight,c.target ?? null,
              c.target===undefined?null:c.metric_code==='S_LEAD'?'DAYS':'COUNT',input.valid_from,ctx.actor.accountId]);
          await client.query(`INSERT INTO supplier_kpi_policy_components(warehouse_id,mode,policy_version,metric_code,config_revision)
            VALUES($1,'UJI',$2,$3,$4)`,[ctx.warehouseId,created.version,c.metric_code,r.revision]);
        }
        await client.query(`INSERT INTO supplier_kpi_policy_categories(warehouse_id,mode,policy_version,category_code,minimum_score,maximum_score)
          SELECT $1,'UJI',$2,c.code,c.minimum,c.maximum FROM jsonb_to_recordset($3::jsonb) c(code text,minimum numeric,maximum numeric)`,
          [ctx.warehouseId,created.version,JSON.stringify(input.categories)]);
        return {result:{...created,state:'PROPOSED'},change:{subjectId:created.id,subjectVersion:1,contextSafe:{outcome:'PROPOSED'}}};
      });
      res.status(result.replayed?200:201).json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    }catch(error){next(error);}
  });

  router.post('/management/kpi-policies/:id/decision',deps.authenticate,deps.csrf,async (req,res,next)=>{
    try {
      const id=parseInput(uuid,req.params.id);
      const input=parseInput(z.object({expected_version:version,decision:z.enum(['APPROVED','REJECTED']),reason}).strict(),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'kpi.decide',[id,hashImportValue(input)],async (client,ctx)=>{
        await access('kpi.config.approve')(client,ctx);
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`supplier-kpi:${ctx.warehouseId}`]);
        const row=await readPolicy(client,ctx.warehouseId,id,true);
        requireDistinctDecisionActor(ctx.actor.accountId,row.maker_id);
        return row;
      },async (client,ctx,row)=>{
        requireExpectedVersion(input.expected_version,row.version);
        requireState(row.decision===null,'Kebijakan sudah diputuskan.');
        try {
          await client.query(`INSERT INTO supplier_kpi_policy_decisions(warehouse_id,mode,policy_version,maker_id,checker_id,decision,reason)
            VALUES($1,'UJI',$2,$3,$4,$5,$6)`,[ctx.warehouseId,row.version,row.maker_id,ctx.actor.accountId,input.decision,input.reason]);
        } catch(error) {
          if ((error as {constraint?:string}).constraint==='ck_kpi_effective_overlap') throw new AppError(409,'KPI_EFFECTIVE_OVERLAP','Periode bertabrakan dengan kebijakan yang disetujui.');
          throw error;
        }
        return {result:{id,version:row.version,decision:input.decision},change:{subjectId:id,subjectVersion:2,contextSafe:{outcome:input.decision}}};
      });
      res.json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    }catch(error){next(error);}
  });
  return router;
}
