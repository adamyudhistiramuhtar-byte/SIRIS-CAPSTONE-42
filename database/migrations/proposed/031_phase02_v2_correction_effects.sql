-- Apply only through an approved UJI migration plan after 025–030.
ALTER TABLE correction_revisions ADD COLUMN evidence_reference VARCHAR(128)
    CHECK (evidence_reference IS NULL OR (evidence_reference = btrim(evidence_reference)
        AND evidence_reference <> '' AND evidence_reference !~ '[[:cntrl:]]')),
    ADD COLUMN source_preview_fingerprint CHAR(64) CHECK (source_preview_fingerprint ~ '^[a-f0-9]{64}$');

CREATE INDEX idx_correction_created_cursor ON correction_requests (warehouse_id, mode, created_at DESC, id DESC);

CREATE FUNCTION siris_require_review_for_source_supersession() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF ((NEW.kind IN ('STOCK','COUNT') AND NEW.metadata->'inventory_basis'->>'supersedes_revision' IS NOT NULL)
        OR (NEW.kind='RECEIVING' AND EXISTS (
            SELECT 1 FROM staging_rows s WHERE s.batch_id=NEW.id AND s.normalized_payload->>'supersedes_event_ref' IS NOT NULL
        ))) AND NOT EXISTS (
            SELECT 1 FROM correction_requests c
            JOIN correction_revisions r ON r.request_id=c.id AND r.revision=c.reviewed_revision
            WHERE c.replacement_batch_id=NEW.id AND c.warehouse_id=NEW.warehouse_id AND c.mode=NEW.mode
              AND c.state='APPLIED' AND c.workflow_kind='COMMITTED'
              AND r.preview_fingerprint=NEW.preview_fingerprint AND r.evidence_reference=NEW.source_reference
        ) THEN
        RAISE EXCEPTION 'Source supersession requires approved correction'
            USING ERRCODE='23514', CONSTRAINT='ck_import_correction_replacement';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_require_review_for_source_supersession BEFORE UPDATE OF status ON import_batches
    FOR EACH ROW WHEN (NEW.mode='UJI' AND NEW.status='COMMITTED' AND OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION siris_require_review_for_source_supersession();

CREATE TABLE inbound_release_revisions (
    inbound_id UUID PRIMARY KEY REFERENCES inbound_references(id) ON DELETE RESTRICT,
    correction_id UUID NOT NULL UNIQUE,
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode = 'UJI'),
    source_row_id UUID NOT NULL UNIQUE REFERENCES staging_rows(id) ON DELETE RESTRICT,
    release_date DATE NOT NULL,
    effective_at TIMESTAMPTZ NOT NULL,
    FOREIGN KEY (correction_id, warehouse_id, mode) REFERENCES correction_requests(id, warehouse_id, mode)
);

CREATE FUNCTION siris_check_inbound_release_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM correction_requests c
        JOIN correction_revisions r ON r.request_id=c.id AND r.revision=c.reviewed_revision
        JOIN inbound_references i ON i.id=NEW.inbound_id AND i.warehouse_id=c.warehouse_id AND i.mode=c.mode
        JOIN import_batches b ON b.id=c.source_batch_id AND b.kind='EXPECTED'
        JOIN staging_rows s ON s.id=r.replacement_row_id AND s.batch_id=r.replacement_batch_id
        WHERE c.id=NEW.correction_id AND c.warehouse_id=NEW.warehouse_id AND c.mode=NEW.mode
          AND c.state='APPLIED' AND c.workflow_kind='COMMITTED' AND c.effective_at=NEW.effective_at
          AND c.source_row_id=i.source_row_id AND i.release_date IS NULL AND r.evidence_reference IS NOT NULL
          AND r.replacement_row_id=NEW.source_row_id AND c.replacement_batch_id=r.replacement_batch_id
          AND s.normalized_payload->>'source_ref'=i.source_ref
          AND (s.normalized_payload->>'release_date')::date=NEW.release_date
    ) THEN
        RAISE EXCEPTION 'Invalid approved release correction' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_check_inbound_release_revision BEFORE INSERT ON inbound_release_revisions
    FOR EACH ROW EXECUTE FUNCTION siris_check_inbound_release_revision();

CREATE TABLE correction_recompute_jobs (
    correction_id UUID PRIMARY KEY,
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode = 'UJI'),
    domain TEXT NOT NULL CHECK (domain IN ('INBOUND','RECONCILIATION')),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','READY','FAILED')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    available_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    lease_until TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    failure_code VARCHAR(32) CHECK (failure_code ~ '^[A-Z][A-Z0-9_]{0,31}$'),
    FOREIGN KEY (correction_id, warehouse_id, mode) REFERENCES correction_requests(id, warehouse_id, mode),
    CHECK ((status = 'PENDING') = (finished_at IS NULL)),
    CHECK ((status = 'FAILED') = (failure_code IS NOT NULL)),
    CHECK (status = 'PENDING' OR lease_until IS NULL)
);
CREATE INDEX idx_correction_recompute_ready ON correction_recompute_jobs (domain, available_at, correction_id)
    WHERE status = 'PENDING';

CREATE FUNCTION siris_preserve_inbound_release_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Approved release history is immutable' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER trg_immutable_inbound_release_revision BEFORE UPDATE OR DELETE ON inbound_release_revisions
    FOR EACH ROW EXECUTE FUNCTION siris_preserve_inbound_release_revision();

DO $grants$
DECLARE
    grantee_name text;
BEGIN
    FOR grantee_name IN
        SELECT DISTINCT r.rolname
        FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
        JOIN pg_roles r ON r.oid=acl.grantee
        WHERE c.oid=to_regclass('import_batches') AND acl.privilege_type='INSERT' AND r.rolname<>current_user
    LOOP
        EXECUTE format('GRANT SELECT, INSERT ON inbound_release_revisions, correction_recompute_jobs TO %I', grantee_name);
    END LOOP;
END;
$grants$;
