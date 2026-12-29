import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requirePermission } from '../../auth/permissions.js';
import { lockCurrentSessionScope } from '../../auth/session-scope.js';
import { appendAuditEvent } from '../../audit/audit.repository.js';
import { BadRequestError, NotFoundError } from '../../errors/app-error.js';
import { readCursor, writeCursor, exactCursorTime } from '../../shared/cursor.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { sha256, uuid } from '../../shared/identifiers.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import { parseInput, scopeQuery, workflowScope } from '../supplier-workflow/workflow.js';

const filters=scopeQuery.extend({ read:z.enum(['all','unread','read']).default('all'),
  limit:z.coerce.number().int().min(1).max(100).default(30),cursor:z.string().min(1).max(250).optional() }).strict();
const cursor=z.tuple([z.literal(1),sha256,exactCursorTime,uuid]);
const scopeSql=`FROM notification_inbox n JOIN workflow_outbox o ON o.id=n.event_id
    AND o.warehouse_id=n.warehouse_id AND o.mode=n.mode AND o.completed_at IS NOT NULL
 JOIN LATERAL siris_workflow_recipients(n.event_id,n.recipient_id) allowed ON allowed.recipient_id=n.recipient_id
 WHERE n.recipient_id=$1 AND n.warehouse_id=$2 AND n.mode='UJI'`;

export function createNotificationInboxRouter(deps:{getPool:()=>Pool;authenticate:RequestHandler;csrf:RequestHandler}) {
  const router=Router();
  router.get('/notifications',deps.authenticate,async (req,res,next) => {
    try {
      const q=parseInput(filters,req.query);
      const ctx=workflowScope(req);
      const hash=hashImportValue([q.warehouse_id,q.read,ctx.actor.accountId]);
      const pos=q.cursor?readCursor(cursor,q.cursor):null;
      if (q.cursor && pos?.[1]!==hash) throw new BadRequestError('Cursor inbox tidak sesuai scope dan filter.','INVALID_CURSOR');
      requirePermission(ctx.actor.role,'notification.own.read');
      const data=await withTransaction(deps.getPool(),'READ COMMITTED',async (client)=>{
        await lockCurrentSessionScope(client,ctx.session,ctx.scope);
        const {rows}=await client.query<{notification_id:string;created_at:string}>(
          `SELECT n.event_id::text AS notification_id,allowed.target_type,allowed.target_id::text,allowed.message_code,
                  CASE WHEN n.read_at IS NULL THEN 'UNREAD' ELSE 'READ' END AS read_status,
                  (SELECT j.status FROM correction_recompute_jobs j WHERE j.correction_id=o.correction_id
                    AND j.warehouse_id=n.warehouse_id AND j.mode=n.mode) AS recompute_status,
                  to_char(n.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
                  to_char(n.read_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS read_at,
                  to_char(o.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS event_at
           ${scopeSql}
             AND ($3::text='all' OR ($3='unread' AND n.read_at IS NULL) OR ($3='read' AND n.read_at IS NOT NULL))
             AND ($4::timestamptz IS NULL OR (n.created_at,n.event_id)<($4::timestamptz,$5::uuid))
           ORDER BY n.created_at DESC,n.event_id DESC LIMIT $6`,[ctx.actor.accountId,ctx.warehouseId,q.read,pos?.[2] ?? null,pos?.[3] ?? null,q.limit+1],
        );
        const {rows:[freshness]}=await client.query(`SELECT count(*) FILTER (WHERE n.read_at IS NULL)::int AS unread_count,
           to_char(max(o.occurred_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS latest_event_at,
           to_char(max((SELECT c.effective_at FROM correction_requests c WHERE c.id=o.correction_id
             AND c.warehouse_id=n.warehouse_id AND c.mode=n.mode)) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS latest_correction_effective_at,
           to_char(max(n.created_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS latest_delivery_at,
           to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS refreshed_at
           ${scopeSql}`,[ctx.actor.accountId,ctx.warehouseId]);
        const {rows:[pending]}=await client.query(`SELECT count(*) FILTER (WHERE o.dead_lettered_at IS NULL)::int AS pending_count,
           count(*) FILTER (WHERE o.dead_lettered_at IS NOT NULL)::int AS failed_count
           FROM workflow_outbox o JOIN LATERAL siris_workflow_recipients(o.id,$1) allowed ON true
           WHERE o.warehouse_id=$2 AND o.mode='UJI' AND o.completed_at IS NULL`,[ctx.actor.accountId,ctx.warehouseId]);
        const items=rows.slice(0,q.limit);
        const last=items.at(-1);
        return {items,warehouse_id:ctx.warehouseId,mode:'UJI',delivery_basis:'POLLING',...freshness,...pending,
          next_cursor:rows.length>q.limit&&last?writeCursor([1,hash,last.created_at,last.notification_id]):null};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    } catch(error){next(error);}
  });

  router.post('/notifications/:id/read',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      parseInput(scopeQuery.strict(),req.query);
      const id=parseInput(uuid,req.params.id);
      const ctx=workflowScope(req);
      requirePermission(ctx.actor.role,'notification.own.mark_read');
      const data=await withTransaction(deps.getPool(),'READ COMMITTED',async (client)=>{
        await lockCurrentSessionScope(client,ctx.session,ctx.scope);
        const {rows:[notice]}=await client.query<{read_at:string|null}>(`SELECT to_char(n.read_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS read_at ${scopeSql} AND n.event_id=$3 FOR UPDATE OF n`,[ctx.actor.accountId,ctx.warehouseId,id]);
        if (!notice) throw new NotFoundError('Notifikasi tidak ditemukan dalam inbox ini.');
        if (notice.read_at) return {notification_id:id,read_at:notice.read_at};
        const {rows:[updated]}=await client.query<{read_at:string}>(`UPDATE notification_inbox SET read_at=clock_timestamp()
          WHERE recipient_id=$1 AND warehouse_id=$2 AND mode='UJI' AND event_id=$3 RETURNING to_char(read_at AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS read_at`,[ctx.actor.accountId,ctx.warehouseId,id]);
        await appendAuditEvent(client,{actorId:ctx.actor.accountId,warehouseId:ctx.warehouseId,mode:'UJI',batchId:null,
          action:'notification.mark_read',outcome:'SUCCESS',correlationId:ctx.correlationId,contextSafe:{notification_id:id}});
        return {notification_id:id,read_at:updated.read_at};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    } catch(error){next(error);}
  });
  return router;
}
