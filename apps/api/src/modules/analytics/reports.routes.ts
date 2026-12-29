import { Router, type RequestHandler } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { appendAuditEvent } from '../../audit/audit.repository.js';
import { lockCurrentSessionScope } from '../../auth/session-scope.js';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { executeIdempotently } from '../../shared/db/idempotency.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { readCursor, writeCursor } from '../../shared/cursor.js';
import { sha256, uuid } from '../../shared/identifiers.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import { inboundSearch } from '../inbound/inbound-order-read.js';
import { listPaging, parseInput, readWorkflow, scopeQuery, timelineCursor, workflowScope } from '../supplier-workflow/workflow.js';
import { analyticsScope, inventoryAnalytics, periodOf, supplierAnalytics, validAnalytics, type AnalyticsScope } from './analytics-read.js';

const kind=z.enum(['SUPPLIER','INVENTORY']);
const reportQuery=analyticsScope.extend({kind});
type ReportQuery=z.infer<typeof reportQuery>;
function validReport(q:ReportQuery) {
  return validAnalytics(q) && (q.kind==='SUPPLIER'?!q.cutoff_id:!Object.values(inboundSearch.parse(q)).some(Boolean));
}
const contentLimit=1_048_576;

async function reportData(client:PoolClient,q:ReportQuery) {
  const period=periodOf(q);
  const common={period,warehouse_id:q.warehouse_id,mode:'UJI' as const};
  if (q.kind==='SUPPLIER') return {kind:q.kind,...common,...await supplierAnalytics(client,q,period)} as const;
  return {kind:q.kind,...common,...await inventoryAnalytics(client,q.warehouse_id,period,q.cutoff_id)} as const;
}
type Report=Awaited<ReturnType<typeof reportData>>;
interface SavedReport {id:string;report_kind:z.infer<typeof kind>;fingerprint:string;created_at:string;
  filters:ReportQuery;data:Report}
const renderAt=`to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at`;

function enforceSize(value:object) {
  if(Buffer.byteLength(JSON.stringify(value),'utf8')>contentLimit) {
    throw new AppError(413,'REPORT_SCOPE_TOO_WIDE','Persempit periode, supplier atau cutoff untuk laporan.');
  }
}

async function loadReport(client:PoolClient,warehouseId:string,id:string) {
  const {rows:[report]}=await client.query<SavedReport>(`SELECT id::text,report_kind,fingerprint,filters,data,${renderAt}
    FROM management_report_snapshots WHERE id=$1 AND warehouse_id=$2 AND mode='UJI'`,[id,warehouseId]);
  if(!report) throw new NotFoundError('Laporan tidak ditemukan pada gudang ini.');
  const {rows:findings}=await client.query<{id:string;supplier_code:string;policy_version:number}>(
    `SELECT id::text,supplier_code,policy_version FROM supplier_scorecard_findings
     WHERE report_id=$1 AND warehouse_id=$2 AND mode='UJI' ORDER BY supplier_code`,[id,warehouseId]);
  return {...report,findings};
}

function csvCell(value:unknown) {
  const text=value==null?'':String(value);
  return '"' + (/^\s*[=+@-]/.test(text)&&typeof value!=='number'&&!/^-?\d+(?:\.\d+)?$/.test(text)?"'":'') + text.replaceAll('"','""') + '"';
}

function csv(report:Report) {
  const common=[report.warehouse_id,report.mode,report.period.from,report.period.to,report.period.asOf];
  const header=['warehouse_id','mode','from','to','as_of','entity','metric','unit','value','numerator','denominator','reason','policy_version'];
  const rows:unknown[][]=[];
  if(report.kind==='SUPPLIER') {
    for(const m of Object.values(report.metrics)) rows.push([...common,null,m.metric,m.unit,m.value,m.numerator,m.denominator,m.unavailable_reason,null]);
    for(const m of report.fill) rows.push([...common,[m.group.supplier_code,m.group.material_code,m.group.uom].join(' / '),'S_FILL',m.unit,m.value,
      m.numerator_exact??m.numerator,m.denominator_exact??m.denominator,m.unavailable_reason,null]);
    for(const a of report.scorecards) rows.push([...common,a.supplier_code,'SCORECARD','FRACTION',a.score,null,null,a.unavailable_reason,a.policy_version]);
  } else {
    for(const m of [report.summary.i_exact,report.summary.i_cover]) rows.push([...common,null,m.metric_code,m.unit,m.value,m.numerator,m.denominator,
      m.value===null?'NO_ELIGIBLE_DATA':null,null]);
    rows.push([...common,null,'I_REPEAT','COUNT',report.summary.i_repeat.value,null,null,
      report.summary.i_repeat.value===null?'NO_LONGITUDINAL_COMPARISON':null,null]);
    for(const line of report.summary.i_var.by_uom) {
      rows.push([...common,null,'I_VAR_NET',line.uom,line.signed_net,null,null,line.signed_net===null?'NO_COMPARABLE_OBSERVATIONS':null,null]);
      rows.push([...common,null,'I_VAR_ABSOLUTE',line.uom,line.absolute,null,null,line.absolute===null?'NO_COMPARABLE_OBSERVATIONS':null,null]);
    }
  }
  return [header,...rows].map((row)=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

export function createReportsRouter(deps:{getPool:()=>Pool;authenticate:RequestHandler;csrf:RequestHandler}) {
  const router=Router();
  router.get('/analytics/scorecards',deps.authenticate,async (req,res,next)=>{
    try {
      const q=parseInput(analyticsScope.omit({cutoff_id:true}).strict().refine(validAnalytics),req.query);
      const period=periodOf(q);
      const data=await readWorkflow(deps.getPool(),req,['PURCHASING','MANAGEMENT'],async(client)=>{
        const model=await supplierAnalytics(client,q as AnalyticsScope,period);
        const result={items:model.scorecards,policy:model.policy,period,population:model.population};
        enforceSize(result);
        return result;
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    }catch(error){next(error);}
  });

  router.get('/management/reports/preview',deps.authenticate,async(req,res,next)=>{
    try {
      const q=parseInput(reportQuery.strict().refine(validReport),req.query);
      const data=await readWorkflow(deps.getPool(),req,['MANAGEMENT'],async(client)=>{
        const report=await reportData(client,q);
        enforceSize(report);
        return {report,fingerprint:hashImportValue(report),snapshot_status:'LIVE_PREVIEW'};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    }catch(error){next(error);}
  });

  router.post('/management/reports',deps.authenticate,deps.csrf,async(req,res,next)=>{
    try {
      const ctx=workflowScope(req);
      parseInput(scopeQuery.strict(),req.query);
      if(ctx.actor.role!=='MANAGEMENT') throw new ForbiddenError();
      const { preview_fingerprint, ...filters }=parseInput(reportQuery.omit({warehouse_id:true,mode:true})
        .extend({preview_fingerprint:sha256.optional()}).strict(),req.body);
      const q={...ctx.scope,...filters};
      if(!validReport(q)) throw new BadRequestError('Filter laporan tidak sesuai scope dan jenis.','INVALID_REPORT_FILTER');
      const key=parseInput(uuid,req.get('idempotency-key'));
      const data=await withTransaction(deps.getPool(),'REPEATABLE READ',async(client)=>{
        await lockCurrentSessionScope(client,ctx.session,ctx.scope);
        return executeIdempotently(client,{actorId:ctx.actor.accountId,warehouseId:ctx.warehouseId,mode:'UJI',operation:'report.create',
          key,requestFields:[hashImportValue(q),...(preview_fingerprint === undefined ? [] : [preview_fingerprint])],retainCompleted:true},()=>false,async()=>{
          const report=await reportData(client,q);
          enforceSize(report);
          const fingerprint=hashImportValue(report);
          if (preview_fingerprint !== undefined && preview_fingerprint !== fingerprint) {
            throw new ConflictError('Data laporan berubah. Muat ulang pratinjau sebelum menyimpan.', 'REPORT_PREVIEW_STALE');
          }
          const {rows:[saved]}=await client.query<{id:string;created_at:string}>(`INSERT INTO management_report_snapshots(
            warehouse_id,mode,created_by,report_kind,filters,data,fingerprint) VALUES($1,'UJI',$2,$3,$4::jsonb,$5::jsonb,$6)
            RETURNING id::text,${renderAt}`,[ctx.warehouseId,ctx.actor.accountId,report.kind,JSON.stringify({...q,as_of:report.period.asOf}),JSON.stringify(report),fingerprint]);
          if(report.kind==='SUPPLIER') {
            const findings=report.scorecards.filter((item)=>item.below_target===true&&item.score!==null&&item.target!==null&&item.policy_version!==null);
            if(findings.length) await client.query(`INSERT INTO supplier_scorecard_findings(report_id,warehouse_id,mode,supplier_code,policy_version,score,target)
              SELECT $1,$2,'UJI',r.supplier_code,r.policy_version,r.score,r.target FROM jsonb_to_recordset($3::jsonb)
                AS r(supplier_code text,policy_version int,score numeric,target numeric)`,[saved.id,ctx.warehouseId,JSON.stringify(findings)]);
          }
          await appendAuditEvent(client,{actorId:ctx.actor.accountId,warehouseId:ctx.warehouseId,mode:'UJI',batchId:null,
            action:'report.create',outcome:'SUCCESS',correlationId:ctx.correlationId,contextSafe:{report_id:saved.id}});
          return {...saved,fingerprint,snapshot_status:'SAVED',report_kind:report.kind};
        });
      });
      res.status(data.replayed?200:201).json({data:{...data.result,replayed:data.replayed},meta:{correlation_id:req.correlationId}});
    }catch(error){next(error);}
  });

  router.get('/management/reports',deps.authenticate,async(req,res,next)=>{
    try {
      const q=parseInput(scopeQuery.extend({...listPaging,kind:kind.optional()}).strict(),req.query);
      const fingerprint=hashImportValue([q.warehouse_id,q.kind]);
      const pos=q.cursor?readCursor(timelineCursor,q.cursor):null;
      if(q.cursor&&pos?.[1]!==fingerprint) throw new BadRequestError('Cursor laporan tidak sesuai filter.','INVALID_CURSOR');
      const data=await readWorkflow(deps.getPool(),req,['MANAGEMENT'],async(client,ctx)=>{
        const {rows}=await client.query<Omit<SavedReport,'data'>>(`SELECT id::text,report_kind,fingerprint,filters,${renderAt}
          FROM management_report_snapshots WHERE warehouse_id=$1 AND mode='UJI' AND ($2::text IS NULL OR report_kind=$2)
          AND ($3::timestamptz IS NULL OR (created_at,id)<($3::timestamptz,$4::uuid)) ORDER BY created_at DESC,id DESC LIMIT $5`,
          [ctx.warehouseId,q.kind ?? null,pos?.[2] ?? null,pos?.[3] ?? null,q.limit+1]);
        const items=rows.slice(0,q.limit);const last=items.at(-1);
        return {items,next_cursor:rows.length>q.limit&&last?writeCursor([1,fingerprint,last.created_at,last.id]):null};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    }catch(error){next(error);}
  });

  router.get('/management/reports/:id',deps.authenticate,async(req,res,next)=>{
    try {
      parseInput(scopeQuery.strict(),req.query);
      const id=parseInput(uuid,req.params.id);
      const data=await readWorkflow(deps.getPool(),req,['MANAGEMENT'],(client,ctx)=>loadReport(client,ctx.warehouseId,id));
      res.json({data,meta:{correlation_id:req.correlationId}});
    }catch(error){next(error);}
  });

  router.get('/management/reports/:id/export',deps.authenticate,async(req,res,next)=>{
    try {
      const q=parseInput(scopeQuery.extend({format:z.enum(['CSV','JSON']).default('CSV')}).strict(),req.query);
      const id=parseInput(uuid,req.params.id);
      const payload=await readWorkflow(deps.getPool(),req,['MANAGEMENT'],async(client,ctx)=>{
        const snapshot=await loadReport(client,ctx.warehouseId,id);
        const body=q.format==='CSV'?csv(snapshot.data):JSON.stringify(snapshot.data);
        if(Buffer.byteLength(body,'utf8')>contentLimit) throw new AppError(413,'REPORT_SCOPE_TOO_WIDE','Ekspor melampaui batas ukuran.');
        await appendAuditEvent(client,{actorId:ctx.actor.accountId,warehouseId:ctx.warehouseId,mode:'UJI',batchId:null,
          action:'report.export',outcome:'SUCCESS',correlationId:ctx.correlationId,contextSafe:{report_id:id}});
        return body;
      });
      res.setHeader('Content-Type',q.format==='CSV'?'text/csv; charset=utf-8':'application/json; charset=utf-8');
      res.setHeader('Content-Disposition','attachment; filename="siris-report.'+(q.format==='CSV'?'csv':'json')+'"');
      res.setHeader('Cache-Control','private, no-store');
      res.send(payload);
    }catch(error){next(error);}
  });
  return router;
}
