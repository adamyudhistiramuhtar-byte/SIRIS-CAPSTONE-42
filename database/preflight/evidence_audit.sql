-- Read-only against 022 or later. Disk availability must be checked in the private storage context.
BEGIN READ ONLY;
SELECT 'evidence_rows' AS check_name,count(*) AS affected FROM evidence
UNION ALL
SELECT 'noncanonical_object_key',count(*) FROM evidence
 WHERE private_storage_key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
UNION ALL
SELECT 'duplicate_storage_key_groups',count(*) FROM (
 SELECT lower(private_storage_key) FROM evidence GROUP BY lower(private_storage_key) HAVING count(*)>1
) grouped
UNION ALL
SELECT 'evidence_target_scope_or_lineage_mismatch',count(*) FROM evidence e JOIN stock_lines l ON l.id=e.stock_line_id
 JOIN stock_snapshots s ON s.id=l.snapshot_id JOIN import_batches b ON b.id=s.batch_id
 LEFT JOIN staging_rows sr ON sr.id=l.source_row_id AND sr.batch_id=b.id
 LEFT JOIN materials m ON m.id=l.material_id AND m.mode=b.mode
 LEFT JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
 WHERE b.kind<>'STOCK' OR b.status<>'COMMITTED' OR b.cutoff_id IS DISTINCT FROM s.cutoff_id
    OR sr.id IS NULL OR c.id IS NULL OR m.id IS NULL
UNION ALL
SELECT 'audit_rows',count(*) FROM audit_events
UNION ALL
SELECT 'audit_unresolved_legacy_batch',count(*) FROM audit_events a LEFT JOIN import_batches b
 ON b.id=a.batch_id AND b.warehouse_id=a.warehouse_id AND b.mode=a.mode
 WHERE a.batch_id IS NOT NULL AND b.id IS NULL
UNION ALL
SELECT 'legacy_evidence_idempotency_rows',count(*) FROM idempotency_records WHERE action_type='evidence.create'
UNION ALL
SELECT 'legacy_evidence_idempotency_unresolved',count(*) FROM idempotency_records i LEFT JOIN evidence e
 ON (i.response_payload->'response'->>'evidence_id')=e.id::text
 WHERE i.action_type='evidence.create' AND (i.status<>'COMPLETED' OR e.id IS NULL)
ORDER BY check_name;
COMMIT;
