-- Read-only preflight for migration 021. Summaries do not expose identifiers.
BEGIN READ ONLY;
SELECT check_name, affected FROM (
    SELECT 'legacy_blank_closing' AS check_name, count(*) AS affected
      FROM receiving_events WHERE is_closing AND btrim(COALESCE(closing_reference,''))=''
    UNION ALL
    SELECT 'legacy_commitment_after_closing', count(*)
      FROM commitment_events c JOIN receiving_events e ON e.inbound_id=c.inbound_id AND e.is_closing
      WHERE c.event_at > e.received_at
    UNION ALL
    SELECT 'legacy_receiving_after_closing', count(*)
      FROM receiving_events r JOIN receiving_events e ON e.inbound_id=r.inbound_id AND e.is_closing
      WHERE r.received_at > e.received_at
    UNION ALL
    SELECT 'legacy_commitment_without_initial', count(*)
      FROM commitment_events c WHERE c.event_type='CHANGE' AND NOT EXISTS (
          SELECT 1 FROM commitment_events i WHERE i.inbound_id=c.inbound_id
              AND i.event_type='INITIAL' AND i.event_at <= c.event_at
      )
    UNION ALL
    SELECT 'legacy_mixed_receiving_uom', count(*)
      FROM receiving_events e JOIN inbound_references r ON r.id=e.inbound_id WHERE e.uom <> r.uom
    UNION ALL
    SELECT 'legacy_expected_source_missing_codes', count(*)
      FROM inbound_references r JOIN staging_rows s ON s.id=r.source_row_id
      WHERE s.normalized_payload->>'material_code' IS NULL OR s.normalized_payload->>'supplier_code' IS NULL
) summary ORDER BY check_name;
COMMIT;
