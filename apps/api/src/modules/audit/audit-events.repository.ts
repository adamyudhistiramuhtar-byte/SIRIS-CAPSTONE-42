import type { Pool, PoolClient } from 'pg';
import { ADMINISTRATIVE_AUDIT_ACTIONS, sanitizeAuditContext } from '../../audit/audit.repository.js';
import { BUSINESS_TIME_ZONE } from '../../shared/business-time.js';

export interface AuditFilter {
  warehouse_id: string;
  batch_id?: string;
  action?: string;
  outcome?: string;
  reason_code?: string;
  correlation_id?: string;
  actor_id?: string;
  module?: string;
  viewer?: { id: string; role: string };
  from?: string;
  to?: string;
  entity_type?: 'RUN' | 'EVIDENCE' | 'CASE' | 'CORRECTION' | 'RECOMMENDATION';
  entity_id?: string;
  limit: number;
  offset: number;
  after?: { time: string; id: string };
  eventId?: string;
}

export async function readAuditEvents(db: Pool | PoolClient, filter: AuditFilter) {
  const { rows:[schema] }=await db.query<{workflow:boolean;evidence:boolean;workflow_evidence:boolean}>(
    `SELECT to_regprocedure('siris_workflow_recipients(uuid,uuid)') IS NOT NULL AS workflow,
            to_regclass('uji_evidence_target_scope') IS NOT NULL AS evidence,
            to_regclass('uji_workflow_evidence_target_scope') IS NOT NULL AS workflow_evidence`,
  );
  const associations=schema?.workflow ? `LEFT JOIN workflow_outbox o ON o.audit_event_id=a.id AND o.warehouse_id=a.warehouse_id AND o.mode=a.mode`
    : `LEFT JOIN LATERAL (SELECT NULL::uuid AS id,NULL::uuid AS case_id,NULL::uuid AS correction_id,NULL::uuid AS recommendation_id) o ON true`;
  const authorizedWorkflow=schema?.workflow ? `OR EXISTS (SELECT 1 FROM siris_workflow_recipients(o.id,$19) permitted
      WHERE ($20<>'PRODUCTION' OR permitted.target_type='WORK_ORDER_REFERENCE'))` : '';
  const evidenceUnion=schema?.evidence ? `UNION ALL SELECT e.id FROM evidence e JOIN uji_evidence_target_scope target ON
       (target.target_kind='COUNT' AND target.target_id=e.count_line_id) OR (target.target_kind='RECEIPT' AND target.target_id=e.receipt_id)
       WHERE e.id=a.evidence_id AND target.warehouse_id=a.warehouse_id AND a.mode='UJI'` : '';
  const workflowEvidenceUnion=schema?.workflow_evidence ? `UNION ALL SELECT e.id FROM evidence e
       JOIN evidence_upload_jobs j ON j.id=e.id AND j.batch_id IS NULL
       JOIN uji_workflow_evidence_target_scope target ON target.warehouse_id=j.warehouse_id
         AND ((target.target_kind='CASE' AND target.target_id=e.supplier_case_id)
           OR (target.target_kind='RECOMMENDATION' AND target.target_id=e.recommendation_id))
       WHERE e.id=a.evidence_id AND target.warehouse_id=a.warehouse_id AND a.mode='UJI'` : '';
  const { rows } = await db.query<{
    id: string; actor_id: string | null; actor_kind: string | null; warehouse_id: string;
    batch_id: string | null; batch_ids: string[]; run_id: string | null; evidence_id: string | null;
    action: string; outcome: string; mode: string; rules_version: string | null; reason_code: string | null;
    correlation_id: string; context_safe: Record<string, unknown>; created_at: Date; time_exact: string;
    case_id: string | null; correction_id: string | null; recommendation_id: string | null;
  }>(
    `SELECT a.id::text,a.actor_id::text,a.actor_kind,a.warehouse_id::text,COALESCE(legacy.id,CASE WHEN a.actor_kind IS NOT NULL THEN a.batch_id END)::text AS batch_id,
            related.batch_ids, run.id::text AS run_id, ev.id::text AS evidence_id,
            o.case_id::text,o.correction_id::text,o.recommendation_id::text,
            a.action,a.outcome,a.mode,a.rules_version,a.reason_code,a.correlation_id::text,a.context_safe,a.created_at,
            to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS time_exact
     FROM audit_events a
     ${associations}
     LEFT JOIN import_batches legacy ON legacy.id=a.batch_id AND legacy.warehouse_id=a.warehouse_id AND legacy.mode=a.mode
     LEFT JOIN LATERAL (
        SELECT ARRAY(SELECT x.batch_id::text FROM audit_event_batches x LEFT JOIN import_batches b ON b.id=x.batch_id
          WHERE x.event_id=a.id AND (b.id IS NULL OR (b.warehouse_id=a.warehouse_id AND b.mode=a.mode))
          ORDER BY x.batch_id LIMIT 20) AS batch_ids
     ) related ON true
     LEFT JOIN LATERAL (
       SELECT r.id FROM reconciliation_runs r
       JOIN stock_snapshots ss ON ss.id=r.stock_snapshot_id JOIN import_batches sb ON sb.id=ss.batch_id
       JOIN count_sessions cs ON cs.id=r.count_session_id JOIN import_batches cb ON cb.id=cs.batch_id
       WHERE r.id=a.run_id AND sb.warehouse_id=a.warehouse_id AND sb.mode=a.mode
       AND cb.warehouse_id=a.warehouse_id AND cb.mode=a.mode
     ) run ON true
     LEFT JOIN LATERAL (
       SELECT e.id FROM evidence e JOIN stock_lines l ON l.id=e.stock_line_id
       JOIN stock_snapshots ss ON ss.id=l.snapshot_id JOIN import_batches sb ON sb.id=ss.batch_id
       WHERE e.id=a.evidence_id AND sb.warehouse_id=a.warehouse_id AND sb.mode=a.mode
       ${evidenceUnion}
       ${workflowEvidenceUnion}
     ) ev ON true
     WHERE a.warehouse_id=$1 AND a.mode='UJI'
       AND NOT (a.action = ANY($16::text[]))
       AND ($2::uuid IS NULL OR legacy.id=$2 OR EXISTS (
         SELECT 1 FROM audit_event_batches x LEFT JOIN import_batches b ON b.id=x.batch_id
         WHERE x.event_id=a.id AND x.batch_id=$2 AND (b.id IS NULL OR (b.warehouse_id=a.warehouse_id AND b.mode=a.mode))))
       AND ($3::text IS NULL OR a.action=$3) AND ($4::text IS NULL OR a.outcome=$4)
       AND ($5::text IS NULL OR a.reason_code=$5) AND ($6::uuid IS NULL OR a.correlation_id=$6)
       AND ($7::date IS NULL OR a.created_at >= ($7::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
       AND ($8::date IS NULL OR a.created_at < (($8::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
       AND ($9::text IS NULL OR ($9='RUN' AND run.id=$10) OR ($9='EVIDENCE' AND ev.id=$10)
         OR ($9='CASE' AND o.case_id=$10) OR ($9='CORRECTION' AND o.correction_id=$10) OR ($9='RECOMMENDATION' AND o.recommendation_id=$10))
       AND ($11::timestamptz IS NULL OR (a.created_at,a.id)<($11::timestamptz,$12::uuid))
       AND ($13::uuid IS NULL OR a.id=$13)
       AND ($17::uuid IS NULL OR a.actor_id=$17)
       AND ($18::text IS NULL OR split_part(a.action,'.',1)=$18 OR ($18='import' AND left(a.action,7)='IMPORT_'))
       AND ($20::text IS NULL OR $20 IN ('WAREHOUSE','MANAGEMENT')
         OR (a.actor_id=$19::uuid AND ($20<>'PRODUCTION' OR a.action IN ('work_order.read','notification.read','notification.mark_read')))
         ${authorizedWorkflow})
     ORDER BY a.created_at DESC,a.id DESC LIMIT $14 OFFSET $15`,
    [filter.warehouse_id, filter.batch_id ?? null, filter.action ?? null, filter.outcome ?? null, filter.reason_code ?? null,
      filter.correlation_id ?? null, filter.from ?? null, filter.to ?? null, filter.entity_type ?? null, filter.entity_id ?? null,
      filter.after?.time ?? null, filter.after?.id ?? null, filter.eventId ?? null, filter.limit + 1, filter.offset,
      ADMINISTRATIVE_AUDIT_ACTIONS,filter.actor_id ?? null, filter.module ?? null,filter.viewer?.id ?? null,filter.viewer?.role ?? null],
  );
  return rows;
}

export function auditEventDto(event: Awaited<ReturnType<typeof readAuditEvents>>[number]) {
  const context = sanitizeAuditContext(event.context_safe);
  // Legacy JSON identifiers are unverified. Emit only the structured scoped identities.
  for (const key of ['warehouse_id','batch_id','preview_revision_id','run_id','evidence_id','stock_line_id','account_id',
    'access_version','permission','granted','case_id','correction_id','recommendation_id','notification_id','policy_id','report_id']) delete context[key];
  return {
    ...event, event_id: event.id, actor_kind: event.actor_kind ?? (event.actor_id ? 'USER' : 'UNKNOWN'),
    created_at: event.time_exact, context_safe: context,
    batch_ids: [...new Set([...(event.batch_id ? [event.batch_id] : []), ...event.batch_ids])],
    association_status: event.batch_id || event.batch_ids.length || event.run_id || event.evidence_id || event.case_id ||
      event.correction_id || event.recommendation_id ? 'LINKED' : 'UNKNOWN',
  };
}
