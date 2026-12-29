// The same predicate drives both the Management projection and the private content policy.
// Parameters are the authorized warehouse and supplier case, in that order.
export const damageOversightAssociations = `
  WITH target AS (
    SELECT c.id AS case_id,d.id AS report_id,d.receipt_id,d.warehouse_id,d.mode
    FROM resolution_cases c JOIN damage_reports d ON d.id=c.damage_report_id
      AND d.warehouse_id=c.warehouse_id AND d.mode=c.mode
    WHERE c.warehouse_id=$1 AND c.id=$2 AND c.mode='UJI' AND c.issue='DAMAGE'
  ), associations AS (
    SELECT a.evidence_id,'CASE_ACTION'::text AS target_type,t.case_id AS target_id,a.case_version
    FROM target t JOIN case_action_evidence a ON a.case_id=t.case_id
    UNION ALL
    SELECT l.evidence_id,CASE WHEN l.damage_report_id IS NOT NULL THEN 'DAMAGE_REPORT'
      WHEN l.verification_id IS NOT NULL THEN 'VERIFICATION' WHEN l.return_id IS NOT NULL THEN 'RETURN' ELSE 'CASE' END,
      COALESCE(l.damage_report_id,l.verification_id,l.return_id,l.case_id),NULL::integer
    FROM target t JOIN workflow_evidence_links l ON l.warehouse_id=t.warehouse_id AND l.mode=t.mode
    LEFT JOIN damage_verifications v ON v.id=l.verification_id AND v.warehouse_id=t.warehouse_id AND v.mode=t.mode
    LEFT JOIN supplier_return_tracks r ON r.id=l.return_id AND r.warehouse_id=t.warehouse_id AND r.mode=t.mode
    WHERE l.case_id=t.case_id OR l.damage_report_id=t.report_id OR v.damage_report_id=t.report_id OR r.damage_report_id=t.report_id
  )
  SELECT a.evidence_id,a.target_type,a.target_id,a.case_version
  FROM associations a JOIN evidence e ON e.id=a.evidence_id AND e.storage_state='READY'
  CROSS JOIN target t
  WHERE (e.supplier_case_id=t.case_id AND EXISTS (
    SELECT 1 FROM evidence_upload_jobs j WHERE j.id=e.id AND j.warehouse_id=t.warehouse_id AND j.supplier_case_id=t.case_id
  )) OR (e.receipt_id=t.receipt_id AND EXISTS (
    SELECT 1 FROM uji_evidence_target_scope s WHERE s.target_kind='RECEIPT' AND s.target_id=t.receipt_id AND s.warehouse_id=t.warehouse_id
  ))`;
