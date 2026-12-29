import type { DamageEvidenceAssociation, DamageReportDetails, ManagementDamageOversightDto } from '@siris/contracts';
import type { PoolClient } from 'pg';
import { damageOversightAssociations } from '../evidence/damage-oversight-associations.js';
import { readCase } from './workflow.js';

const utc = (column: string) => `to_char(${column} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export async function readDamageOversight(client: PoolClient, report: DamageReportDetails): Promise<ManagementDamageOversightDto> {
  const warehouseId = report.warehouse_id;
  const item = await readCase(client, warehouseId, report.id, true);
  const reportScope = [report.id,warehouseId];
  const { rows:[source] } = await client.query<NonNullable<ManagementDamageOversightDto['source']>>(`
    SELECT i.supplier_id::text,i.material_id::text,
      COALESCE(i.supplier_code_at_import,s.normalized_payload->>'supplier_code') AS supplier_code,i.supplier_name_at_import AS supplier_name,
      COALESCE(i.material_code_at_import,s.normalized_payload->>'material_code') AS material_code,m.name AS material_name,
      r.event_ref AS receipt_ref,${utc('r.received_at')} AS received_at,i.requested_date::text,
      s.normalized_payload->>'po_ref' AS po_ref,s.normalized_payload->>'line_ref' AS line_ref,s.normalized_payload->>'order_date' AS order_date
    FROM inbound_references i JOIN receiving_events r ON r.inbound_id=i.id
    LEFT JOIN staging_rows s ON s.id=i.source_row_id AND EXISTS (
      SELECT 1 FROM import_batches b WHERE b.id=s.batch_id AND b.kind='EXPECTED' AND b.status='COMMITTED'
        AND b.warehouse_id=i.warehouse_id AND b.mode=i.mode
    ) LEFT JOIN materials m ON m.id=i.material_id AND m.mode=i.mode
    WHERE i.id=$1 AND i.warehouse_id=$2 AND i.mode='UJI' AND r.id=$3`,[report.inbound_id,warehouseId,report.receipt_id]);
  const { rows:reportRevisions } = await client.query<ManagementDamageOversightDto['report_revisions'][number]>(`
    SELECT revision,damaged_quantity::text,condition,quarantine_reference,${utc('occurred_at')} AS occurred_at,actor_id::text,reason
    FROM damage_report_revisions WHERE damage_report_id=$1 ORDER BY revision DESC`,[report.id]);
  const { rows:dispositions } = await client.query<ManagementDamageOversightDto['dispositions'][number]>(`
    SELECT version,previous_version,option,quantity::text,uom,decided_by::text,supplier_confirmation_ref,reason,
      ${utc('effective_at')} AS effective_at,${utc('due_at')} AS due_at
    FROM disposition_versions WHERE damage_report_id=$1 ORDER BY version DESC`,[report.id]);
  const { rows:verifications } = await client.query<ManagementDamageOversightDto['verifications'][number]>(`
    SELECT id::text,disposition_version,return_id::text,execution_id::text,execution_reference,verifier_id::text,outcome,
      quantity::text,uom,condition,reason,${utc('executed_at')} AS executed_at,${utc('verified_at')} AS verified_at
    FROM damage_verifications WHERE damage_report_id=$1 AND warehouse_id=$2 AND mode='UJI' ORDER BY verified_at DESC,id DESC`,reportScope);
  const { rows:returns } = await client.query<ManagementDamageOversightDto['returns'][number]>(`
    SELECT r.id::text,r.disposition_version,r.erp_reference,r.state,r.version,r.quantity::text,r.uom,
      ${utc('h.sent_at')} AS sent_at,${utc('h.confirmed_at')} AS confirmed_at,${utc('h.closed_at')} AS closed_at,h.actions
    FROM supplier_return_tracks r CROSS JOIN LATERAL (
      SELECT min(a.occurred_at) FILTER (WHERE a.state='SENT') AS sent_at,
        min(a.occurred_at) FILTER (WHERE a.state='CONFIRMED') AS confirmed_at,
        min(a.occurred_at) FILTER (WHERE a.state='CLOSED') AS closed_at,
        COALESCE(jsonb_agg(jsonb_build_object('return_version',a.return_version,'state',a.state,'actor_id',a.actor_id,
          'reason',a.reason,'occurred_at',${utc('a.occurred_at')}) ORDER BY a.return_version DESC),'[]'::jsonb) AS actions
      FROM supplier_return_actions a WHERE a.return_id=r.id
    ) h WHERE r.damage_report_id=$1 AND r.warehouse_id=$2 AND r.mode='UJI' ORDER BY r.disposition_version DESC,r.id`,reportScope);
  const { rows:caseActions } = await client.query<ManagementDamageOversightDto['case_actions'][number]>(`
    SELECT a.case_version,a.actor_id::text,a.action,a.reason,a.review_lane,${utc('a.occurred_at')} AS occurred_at,
      s.channel,s.supplier_reference,s.summary,${utc('s.occurred_at')} AS contact_occurred_at
    FROM case_actions a LEFT JOIN supplier_case_contacts s ON s.case_id=a.case_id AND s.case_version=a.case_version
    WHERE a.case_id=$1 ORDER BY a.case_version DESC`,[item.id]);
  const { rows:tasks } = await client.query<ManagementDamageOversightDto['follow_up_tasks'][number]>(`
    SELECT id::text,version,state,assigned_to::text,${utc('due_at')} AS due_at FROM management_recommendations
    WHERE source_case_id=$1 AND warehouse_id=$2 AND mode='UJI' ORDER BY updated_at DESC,id DESC`,[item.id,warehouseId]);
  const { rows:evidence } = await client.query<DamageEvidenceAssociation>(`
    SELECT evidence_id::text,target_type,target_id::text,case_version FROM (${damageOversightAssociations}) a
    ORDER BY target_type,target_id,case_version,evidence_id`,[warehouseId,item.id]);
  const { id, version, state, owner_id, assignee_id, due_at, updated_at } = item;
  return { mode:'UJI',report,case:{id,version,state,owner_id,assignee_id,due_at,updated_at},source:source ?? null,
    report_revisions:reportRevisions,dispositions,verifications,returns,case_actions:caseActions,follow_up_tasks:tasks,evidence_associations:evidence };
}
