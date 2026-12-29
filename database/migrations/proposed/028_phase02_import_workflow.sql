-- Register after 025–027. The existing commit audit becomes the durable event producer.
CREATE FUNCTION siris_publish_import_commit() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO workflow_outbox (warehouse_id, mode, audit_event_id, batch_id, subject_version)
    VALUES (NEW.warehouse_id, NEW.mode, NEW.id, NEW.batch_id, 1);
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_publish_uji_import_commit AFTER INSERT ON audit_events
    FOR EACH ROW WHEN (NEW.mode = 'UJI' AND NEW.action = 'import.commit'
        AND NEW.outcome = 'SUCCESS' AND NEW.batch_id IS NOT NULL)
    EXECUTE FUNCTION siris_publish_import_commit();

CREATE FUNCTION siris_guard_import_replacement_commit() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM correction_replacement_batches link
        JOIN correction_requests c ON c.id = link.request_id
        WHERE link.batch_id = NEW.id
          AND ((NEW.status = 'CANCELLED' AND c.workflow_kind = 'COMMITTED' AND c.state IN ('REQUESTED','APPROVED'))
            OR (NEW.status = 'COMMITTED' AND (c.state <> 'APPLIED' OR c.replacement_batch_id IS DISTINCT FROM link.batch_id
            OR (c.workflow_kind = 'COMMITTED' AND NOT EXISTS (
                SELECT 1 FROM correction_revisions r
                WHERE r.request_id = c.id AND r.revision = c.reviewed_revision
                  AND r.replacement_batch_id = NEW.id AND r.preview_fingerprint = NEW.preview_fingerprint
            )))))
    ) THEN
        RAISE EXCEPTION 'Correction replacement is not authorized to commit'
            USING ERRCODE = '23514', CONSTRAINT = 'ck_import_correction_replacement';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_guard_import_replacement_commit BEFORE UPDATE OF status ON import_batches
    FOR EACH ROW WHEN (NEW.mode = 'UJI' AND NEW.status IN ('COMMITTED','CANCELLED') AND OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION siris_guard_import_replacement_commit();

-- Mirror 020: only existing import-write grantees need these grants.
DO $grants$
DECLARE
    grantee_name text;
BEGIN
    FOR grantee_name IN
        SELECT DISTINCT r.rolname
        FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
        JOIN pg_roles r ON r.oid = acl.grantee
        WHERE c.oid = to_regclass('import_batches') AND acl.privilege_type = 'INSERT'
          AND r.rolname <> current_user
    LOOP
        EXECUTE format('GRANT SELECT,INSERT ON correction_requests, correction_revisions, correction_replacement_batches, workflow_outbox TO %I', grantee_name);
        EXECUTE format('GRANT UPDATE (state, version, updated_at, reviewed_revision, reviewed_by, reviewed_at, review_reason, applied_by, replacement_batch_id, applied_at, effective_at, cancelled_by, cancelled_at, cancellation_reason) ON correction_requests TO %I', grantee_name);
    END LOOP;
END;
$grants$;
