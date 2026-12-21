-- Read-only on schemas 021 and later. Counts are scoped to UJI.
BEGIN READ ONLY;
WITH inventory_batches AS (
    SELECT id, warehouse_id, cutoff_id, kind, mode, metadata
    FROM import_batches WHERE mode='UJI' AND kind IN ('STOCK','COUNT') AND status='COMMITTED'
), run_scope AS (
    SELECT r.id, r.stock_snapshot_id, r.count_session_id, r.rule_version, r.commit_order,
           sb.warehouse_id, sb.mode, ss.cutoff_id, sb.id AS stock_batch_id, cb.id AS count_batch_id,
           cb.warehouse_id AS count_warehouse_id, cb.mode AS count_mode, cs.cutoff_id AS count_cutoff_id,
           sb.cutoff_id AS stock_batch_cutoff_id, cb.cutoff_id AS count_batch_cutoff_id
    FROM reconciliation_runs r JOIN stock_snapshots ss ON ss.id=r.stock_snapshot_id
    JOIN count_sessions cs ON cs.id=r.count_session_id
    JOIN import_batches sb ON sb.id=ss.batch_id JOIN import_batches cb ON cb.id=cs.batch_id
    WHERE sb.mode='UJI' OR cb.mode='UJI'
)
SELECT 'stock_multi_uom_materials' AS check_name, count(*) AS affected FROM (
    SELECT l.snapshot_id,l.material_id FROM stock_lines l JOIN stock_snapshots s ON s.id=l.snapshot_id
    JOIN inventory_batches b ON b.id=s.batch_id GROUP BY l.snapshot_id,l.material_id HAVING count(*)>1
) duplicates
UNION ALL
SELECT 'count_multi_uom_materials', count(*) FROM (
    SELECT l.session_id,l.material_id FROM count_lines l JOIN count_sessions s ON s.id=l.session_id
    JOIN inventory_batches b ON b.id=s.batch_id GROUP BY l.session_id,l.material_id HAVING count(*)>1
) duplicates
UNION ALL
SELECT 'committed_source_without_basis', count(*) FROM inventory_batches WHERE metadata->'inventory_basis' IS NULL
UNION ALL
SELECT 'legacy_support_rows', count(*) FROM stock_support_rows l JOIN stock_snapshots s ON s.id=l.snapshot_id
JOIN inventory_batches b ON b.id=s.batch_id
UNION ALL
SELECT 'legacy_run_duplicate_pair_groups', count(*) FROM (
    SELECT stock_snapshot_id,count_session_id,rule_version FROM run_scope
    GROUP BY stock_snapshot_id,count_session_id,rule_version HAVING count(*)>1
) duplicates
UNION ALL
SELECT 'legacy_run_without_commit_order', count(*) FROM run_scope WHERE commit_order IS NULL
UNION ALL
SELECT 'run_scope_or_cutoff_mismatch', count(*) FROM run_scope r LEFT JOIN cutoff_contexts c
ON c.id=r.cutoff_id AND c.warehouse_id=r.warehouse_id AND c.mode=r.mode
WHERE c.id IS NULL OR r.mode IS DISTINCT FROM r.count_mode OR r.warehouse_id IS DISTINCT FROM r.count_warehouse_id
   OR r.cutoff_id IS DISTINCT FROM r.count_cutoff_id OR r.cutoff_id IS DISTINCT FROM r.stock_batch_cutoff_id
   OR r.cutoff_id IS DISTINCT FROM r.count_batch_cutoff_id
UNION ALL
SELECT 'unscoped_reconciliation_line_source', count(*) FROM reconciliation_lines l JOIN run_scope r ON r.id=l.run_id
LEFT JOIN stock_lines sl ON sl.id=l.stock_line_id AND sl.snapshot_id=r.stock_snapshot_id AND sl.material_id=l.material_id
LEFT JOIN count_lines cl ON cl.id=l.count_line_id AND cl.session_id=r.count_session_id AND cl.material_id=l.material_id
LEFT JOIN staging_rows sr ON sr.id=sl.source_row_id AND sr.batch_id=r.stock_batch_id
LEFT JOIN staging_rows cr ON cr.id=cl.source_row_id AND cr.batch_id=r.count_batch_id
WHERE (l.stock_line_id IS NOT NULL AND sr.id IS NULL) OR (l.count_line_id IS NOT NULL AND cr.id IS NULL)
ORDER BY check_name;
COMMIT;
