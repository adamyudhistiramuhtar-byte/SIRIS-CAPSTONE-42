import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import type { DashboardQueueItemDto } from '@siris/contracts';
import { BadRequestError } from '../../errors/app-error.js';
import { BUSINESS_TIME_ZONE } from '../../shared/business-time.js';
import { selectInboundOrders, inboundSearch } from '../inbound/inbound-order-read.js';
import { summarizeOperationalFindings } from '../exception/inbound-exception.js';
import { parseInput, readWorkflow } from '../supplier-workflow/workflow.js';
import { summarizeWorkOrderMaterials } from '../work-order/work-order.repository.js';
import { analyticsScope, conditionalMetrics, inventoryAnalytics, periodOf, supplierAnalytics, validAnalytics } from './analytics-read.js';

type QueueRow = Omit<DashboardQueueItemDto, 'href'>;
interface QueueSummary { open: number; overdue: number; priority_items: QueueRow[] }

const queueRoutes: Record<QueueRow['target_type'], string> = {
  DAMAGE_REPORT: '/damage-reports',
  DISCREPANCY_CASE: '/inventory/discrepancy-cases',
  SUPPLIER_CASE: '/supplier-cases',
  RECOMMENDATION: '/recommendations',
};

function projectQueue(summary: QueueSummary) {
  return {
    ...summary,
    priority_items: summary.priority_items.map((item):DashboardQueueItemDto => ({
      ...item, href:`${queueRoutes[item.target_type]}/${item.id}`,
    })),
  };
}

export function createDashboardRouter(deps:{getPool:()=>Pool;authenticate:RequestHandler}) {
  const router=Router();
  router.get('/dashboard',deps.authenticate,async (req,res,next)=>{
    try {
      const q=parseInput(analyticsScope.strict().refine(validAnalytics),req.query);
      const period=periodOf(q);
      const search=inboundSearch.parse(q);
      const { item_code, item_name, source_ref, ...otherInboundFilters }=search;
      const data=await readWorkflow(deps.getPool(),req,['WAREHOUSE','PURCHASING','MANAGEMENT','PRODUCTION'],async (client,ctx)=>{
        const base={warehouse_id:ctx.warehouseId,mode:'UJI',role:ctx.actor.role,period,refreshed_at:new Date().toISOString()};
        const woScope={warehouseId:ctx.warehouseId,from:period.from,to:period.to ?? period.asOf,
          materialCode:item_code,materialName:item_name,inboundRef:source_ref};
        if(ctx.actor.role==='PRODUCTION') {
          if (q.cutoff_id || Object.values(otherInboundFilters).some((value)=>value!==undefined)) {
            throw new BadRequestError('Filter dashboard Production harus mengacu pada referensi WO, material, atau periode pencatatan.', 'INVALID_DASHBOARD_FILTER');
          }
          const workOrders=await summarizeWorkOrderMaterials(client,woScope);
          return {...base,work_orders:{...workOrders,href:'/materials/work-orders',risk:conditionalMetrics[7]}};
        }
        const workOrders=ctx.actor.role==='MANAGEMENT'?await summarizeWorkOrderMaterials(client,woScope):null;
        const inventory=ctx.actor.role==='PURCHASING'?null:await inventoryAnalytics(client,ctx.warehouseId,period,q.cutoff_id);
        const supplier=ctx.actor.role==='WAREHOUSE'?null:await supplierAnalytics(client,q,period);
        const {evaluations}=await selectInboundOrders(client,ctx.warehouseId,period.asOf,search);
        const scopedInboundIds=Object.values(search).some((value)=>value!==undefined)?evaluations.map((row)=>row.inbound_id):null;
        const incoming=evaluations.filter((row)=>{
          const date=row.is_final?row.assessment.closing_date:row.assessment.requested_date;
          return !!date&&(!period.from||date>=period.from)&&date<=(period.to ?? period.asOf);
        });
        const daily=new Map<string,{date:string;open:number;final:number;open_overdue:number}>();
        for(const row of incoming) {
          const date=row.is_final?row.assessment.closing_date!:row.assessment.requested_date;
          const day=daily.get(date) ?? {date,open:0,final:0,open_overdue:0};
          if(row.is_final) day.final++; else day.open++;
          if(row.open_overdue) day.open_overdue++;
          daily.set(date,day);
        }
        const {rows:[fresh]}=await client.query(`WITH boundary AS (
            SELECT (($3::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}') AS end_at
          ), recompute AS (
            SELECT count(*) FILTER (WHERE j.status='PENDING')::int AS pending,
              count(*) FILTER (WHERE j.status='FAILED')::int AS failed,
              to_char(max(c.effective_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS latest_effective_at
            FROM correction_recompute_jobs j JOIN correction_requests c
              ON c.id=j.correction_id AND c.warehouse_id=j.warehouse_id AND c.mode=j.mode
            CROSS JOIN boundary
            WHERE j.warehouse_id=$1 AND j.mode='UJI' AND ($2::text IS NULL OR j.domain=$2) AND c.effective_at<end_at
          )
          SELECT recompute.*, (SELECT to_char(max(a.created_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
            FROM audit_events a JOIN import_batches b ON b.id=a.batch_id AND b.warehouse_id=a.warehouse_id AND b.mode=a.mode
            CROSS JOIN boundary WHERE a.warehouse_id=$1 AND a.mode='UJI'
               AND a.action IN ('import.commit','IMPORT_COMMITTED') AND a.outcome='SUCCESS'
               AND b.status='COMMITTED' AND ($4::text[] IS NULL OR b.kind=ANY($4)) AND a.created_at<end_at
          ) AS latest_source_commit_at FROM recompute`,[ctx.warehouseId,
          ctx.actor.role==='PURCHASING'?'INBOUND':null,period.asOf,
          ctx.actor.role==='PURCHASING'?['EXPECTED','COMMITMENT','RECEIVING']:null]);
        const {rows:[cases]}=await client.query<QueueSummary>(`WITH scoped AS (
            SELECT c.id,c.damage_report_id,c.issue,c.state,c.due_at,c.updated_at,
              COALESCE(c.due_at<statement_timestamp(),false) AS overdue
            FROM resolution_cases c WHERE c.warehouse_id=$1 AND c.mode='UJI' AND c.state NOT IN ('RESOLVED','CANCELLED')
              AND ($2::text[] IS NULL OR c.issue=ANY($2))
              AND ($3::date IS NULL OR c.occurred_at>=($3::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
              AND c.occurred_at<(($4::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}')
              AND ($5::uuid IS NULL OR c.issue<>'STOCK_DISCREPANCY' OR EXISTS (
                SELECT 1 FROM reconciliation_lines l JOIN reconciliation_runs r ON r.id=l.run_id
                JOIN stock_snapshots s ON s.id=r.stock_snapshot_id JOIN import_batches b ON b.id=s.batch_id
                WHERE l.id=c.reconciliation_line_id AND s.cutoff_id=$5 AND b.warehouse_id=c.warehouse_id AND b.mode=c.mode))
              AND (c.issue NOT IN ('DELIVERY_DELAY','QUANTITY_MISMATCH','DAMAGE') OR $6::uuid[] IS NULL
                OR c.inbound_id=ANY($6) OR EXISTS (SELECT 1 FROM damage_reports d WHERE d.id=c.damage_report_id
                  AND d.warehouse_id=c.warehouse_id AND d.mode=c.mode AND d.inbound_id=ANY($6)))
          ), priority AS (
            SELECT COALESCE(damage_report_id,id)::text AS id,
              CASE issue WHEN 'DAMAGE' THEN 'DAMAGE_REPORT' WHEN 'STOCK_DISCREPANCY' THEN 'DISCREPANCY_CASE'
                ELSE 'SUPPLIER_CASE' END AS target_type, state, overdue,
              to_char(due_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS due_at, updated_at
            FROM scoped WHERE issue IN ('DAMAGE','STOCK_DISCREPANCY','DELIVERY_DELAY','QUANTITY_MISMATCH')
            ORDER BY due_at ASC NULLS LAST,updated_at DESC,id DESC LIMIT 8
          )
          SELECT count(*)::int AS open,count(*) FILTER (WHERE overdue)::int AS overdue,
            COALESCE((SELECT jsonb_agg(to_jsonb(p)-'updated_at' ORDER BY p.due_at ASC NULLS LAST,p.updated_at DESC,p.id DESC)
              FROM priority p),'[]') AS priority_items FROM scoped`,[ctx.warehouseId,
          ctx.actor.role==='WAREHOUSE'?['STOCK_DISCREPANCY','DAMAGE']:ctx.actor.role==='PURCHASING'?['DELIVERY_DELAY','QUANTITY_MISMATCH','DAMAGE']:null,
          period.from ?? null,period.to ?? period.asOf,q.cutoff_id ?? null,scopedInboundIds]);
        const {rows:[tasks]}=ctx.actor.role==='WAREHOUSE'?{rows:[null]}:await client.query<QueueSummary>(`WITH scoped AS (
          SELECT id,state,due_at,updated_at,COALESCE(due_at<statement_timestamp(),false) AS overdue
          FROM management_recommendations WHERE warehouse_id=$1 AND mode='UJI' AND state<>'RESOLVED'
            AND ($2::uuid IS NULL OR assigned_to=$2)
        ), priority AS (
          SELECT id::text,'RECOMMENDATION' AS target_type,state,overdue,
            to_char(due_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS due_at,updated_at
          FROM scoped ORDER BY due_at ASC NULLS LAST,updated_at DESC,id DESC LIMIT 8
        )
        SELECT count(*)::int AS open,count(*) FILTER (WHERE overdue)::int AS overdue,
          COALESCE((SELECT jsonb_agg(to_jsonb(p)-'updated_at' ORDER BY p.due_at ASC NULLS LAST,p.updated_at DESC,p.id DESC)
            FROM priority p),'[]') AS priority_items FROM scoped`,
          [ctx.warehouseId,ctx.actor.role==='PURCHASING'?ctx.actor.accountId:null]);
        const {rows:[stock]}=inventory?await client.query(`WITH scoped AS (
          SELECT s.id FROM stock_snapshots s JOIN import_batches b ON b.id=s.batch_id AND b.kind='STOCK' AND b.status='COMMITTED'
          JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
          WHERE b.warehouse_id=$1 AND b.mode='UJI' AND NOT uji_inventory_revision_superseded(b)
           AND ($2::date IS NULL OR c.cutoff_date>=$2) AND c.cutoff_date<=$3::date AND ($4::uuid IS NULL OR c.id=$4))
          SELECT (SELECT count(*)::int FROM scoped) AS snapshot_count,
            (SELECT count(DISTINCT l.material_id)::int FROM scoped s JOIN stock_lines l ON l.snapshot_id=s.id) AS material_count,
            (SELECT count(*)::int FROM scoped s JOIN stock_support_rows r ON r.snapshot_id=s.id AND r.component='movement') AS movement_count`,
          [ctx.warehouseId,period.from ?? null,period.to ?? period.asOf,q.cutoff_id ?? null]):{rows:[null]};
        return {...base,inbound:{source_count:incoming.length,...summarizeOperationalFindings(incoming),
          open_backlog_count:incoming.filter((row)=>!row.is_final).length,
          open_overdue_count:incoming.filter((row)=>row.open_overdue).length,
          final_exception_count:incoming.filter((row)=>row.is_final&&row.final_exceptions.length>0).length,
          href:ctx.actor.role==='MANAGEMENT'?'/inbound/exceptions/summary':'/inbound/orders'},
          charts:{inbound:{unit:'COUNT',series:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date))}},
          inventory:inventory?{stock,metrics:inventory.summary,coverage:inventory.cutoff_population,href:'/inventory/metrics'}:null,
          supplier:supplier?{metrics:supplier.metrics,population:supplier.population,policy:supplier.policy,
            scorecard_count:supplier.scorecards.length,href:'/inbound/metrics'}:null,
          ...(workOrders ? {work_orders:{...workOrders,risk:conditionalMetrics[7]}} : {}),
          cases:{...projectQueue(cases),period_basis:'CASE_OCCURRED_AT'},
          tasks:tasks?{...projectQueue(tasks),period_basis:'CURRENT_OPEN_TASKS'}:null,
          freshness:{...fresh,delivery_basis:'POLLING'},conditional_metrics:conditionalMetrics};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    }catch(error){next(error);}
  });
  return router;
}
