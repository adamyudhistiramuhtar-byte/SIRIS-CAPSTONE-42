-- Read-only legacy import summary. Counts only: no business values or credentials.
BEGIN READ ONLY;

SELECT check_name, affected
FROM (
    SELECT 'stock_material_multiple_rows' AS check_name, count(*) AS affected
    FROM (
        SELECT snapshot_id, material_id FROM stock_lines
        GROUP BY snapshot_id, material_id HAVING count(*) > 1
    ) invalid
    UNION ALL
    SELECT 'count_material_multiple_rows', count(*)
    FROM (
        SELECT session_id, material_id FROM count_lines
        GROUP BY session_id, material_id HAVING count(*) > 1
    ) invalid
    UNION ALL
    SELECT 'stock_cutoff_scope_mismatch', count(*)
    FROM stock_snapshots s
    JOIN import_batches b ON b.id=s.batch_id
    JOIN cutoff_contexts c ON c.id=s.cutoff_id
    WHERE b.kind <> 'STOCK' OR b.cutoff_id IS DISTINCT FROM c.id
       OR b.warehouse_id <> c.warehouse_id OR b.mode <> c.mode
    UNION ALL
    SELECT 'count_cutoff_scope_mismatch', count(*)
    FROM count_sessions s
    JOIN import_batches b ON b.id=s.batch_id
    JOIN cutoff_contexts c ON c.id=s.cutoff_id
    WHERE b.kind <> 'COUNT' OR b.cutoff_id IS DISTINCT FROM c.id
       OR b.warehouse_id <> c.warehouse_id OR b.mode <> c.mode
    UNION ALL
    SELECT 'inbound_source_scope_mismatch', count(*)
    FROM (
        SELECT r.source_row_id, r.warehouse_id, r.mode, 'EXPECTED' AS kind FROM inbound_references r
        UNION ALL
        SELECT e.source_row_id, r.warehouse_id, r.mode, 'COMMITMENT'
        FROM commitment_events e JOIN inbound_references r ON r.id=e.inbound_id
        UNION ALL
        SELECT e.source_row_id, r.warehouse_id, r.mode, 'RECEIVING'
        FROM receiving_events e JOIN inbound_references r ON r.id=e.inbound_id
    ) events
    JOIN staging_rows s ON s.id=events.source_row_id
    JOIN import_batches b ON b.id=s.batch_id
    WHERE b.warehouse_id <> events.warehouse_id OR b.mode <> events.mode OR b.kind <> events.kind
    UNION ALL
    SELECT 'staged_rows_without_normalized_source', count(*)
    FROM staging_rows WHERE normalized_payload IS NULL
    UNION ALL
    SELECT 'legacy_idempotency_null_actor', count(*)
    FROM idempotency_records WHERE actor_id IS NULL
    UNION ALL
    SELECT 'legacy_import_commit_in_progress', count(*)
    FROM idempotency_records WHERE status='IN_PROGRESS' AND action_type IN ('import.commit', 'import.recovery')
) summary
ORDER BY check_name;

COMMIT;
