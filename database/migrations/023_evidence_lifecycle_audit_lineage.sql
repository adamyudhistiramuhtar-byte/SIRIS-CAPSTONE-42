-- Legacy evidence and audit rows stay in place. The verified-at field has no historical backfill.
ALTER TABLE evidence ADD COLUMN storage_state TEXT NOT NULL DEFAULT 'LEGACY_UNVERIFIED',
    ADD COLUMN verified_at TIMESTAMPTZ,
    ADD CONSTRAINT ck_evidence_storage_state CHECK (
        (storage_state='READY' AND verified_at IS NOT NULL) OR
        (storage_state IN ('LEGACY_UNVERIFIED','PENDING_FINALIZE','FAILED') AND verified_at IS NULL));

CREATE TABLE evidence_upload_jobs (
    id UUID PRIMARY KEY,
    actor_id UUID NOT NULL REFERENCES users(id),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    batch_id UUID NOT NULL REFERENCES import_batches(id),
    stock_line_id UUID NOT NULL REFERENCES stock_lines(id),
    idempotency_key UUID NOT NULL,
    request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    staging_key UUID NOT NULL UNIQUE CHECK (staging_key <> id),
    file_hash CHAR(64) NOT NULL CHECK (file_hash ~ '^[0-9a-f]{64}$'),
    file_name VARCHAR(255) NOT NULL CHECK (btrim(file_name)<>''),
    media_type TEXT NOT NULL CHECK (media_type IN ('application/pdf','image/jpeg','image/png')),
    size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
    state TEXT NOT NULL CHECK (state IN ('UPLOADING','PENDING_FINALIZE','READY','FAILED')),
    lease_token UUID,
    lease_until TIMESTAMPTZ,
    correlation_id UUID NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts>=0),
    failure_code TEXT,
    renewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    runnable_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    accepted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (actor_id,idempotency_key),
    CHECK ((lease_token IS NULL)=(lease_until IS NULL)),
    CHECK (state<>'UPLOADING' OR (lease_token IS NOT NULL AND accepted_at IS NULL)),
    CHECK (state NOT IN ('PENDING_FINALIZE','READY') OR accepted_at IS NOT NULL),
    CHECK (state NOT IN ('READY','FAILED') OR lease_token IS NULL)
);

CREATE INDEX idx_evidence_storage_reference ON evidence(lower(private_storage_key));

CREATE INDEX idx_evidence_jobs_runnable ON evidence_upload_jobs (runnable_at,id)
    WHERE state IN ('UPLOADING','PENDING_FINALIZE');

CREATE TABLE evidence_cleanup_claims (
    object_key UUID PRIMARY KEY,
    warehouse_id UUID REFERENCES warehouses(id),
    batch_id UUID REFERENCES import_batches(id),
    captured_identity TEXT NOT NULL,
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    removed_at TIMESTAMPTZ
);

CREATE OR REPLACE FUNCTION assert_evidence_job_scope() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM stock_lines l JOIN stock_snapshots s ON s.id=l.snapshot_id
        JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id
        JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
        JOIN staging_rows sr ON sr.id=l.source_row_id AND sr.batch_id=b.id
        JOIN materials m ON m.id=l.material_id AND m.mode=b.mode
        WHERE l.id=NEW.stock_line_id AND b.id=NEW.batch_id AND b.warehouse_id=NEW.warehouse_id
          AND b.mode='UJI' AND b.kind='STOCK' AND b.status='COMMITTED'
    ) THEN
        RAISE EXCEPTION 'Evidence job target is out of scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_evidence_job_scope BEFORE INSERT OR UPDATE OF stock_line_id,batch_id,warehouse_id ON evidence_upload_jobs
    FOR EACH ROW EXECUTE FUNCTION assert_evidence_job_scope();

ALTER TABLE audit_events ADD COLUMN actor_kind TEXT CHECK (actor_kind IN ('USER','SYSTEM')),
    ADD COLUMN rules_version VARCHAR(64);
ALTER TABLE audit_events DROP CONSTRAINT audit_events_outcome_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_outcome_check
    CHECK (outcome IN ('SUCCESS','FAILURE','CANCELLED','DENIED','PENDING','REPLAYED'));
CREATE TRIGGER trg_audit_events_no_truncate BEFORE TRUNCATE ON audit_events
    FOR EACH STATEMENT EXECUTE FUNCTION siris_reject_audit_mutation();

CREATE TABLE audit_event_batches (
    event_id UUID NOT NULL REFERENCES audit_events(id) ON DELETE RESTRICT,
    -- Scoped on insert. As in migration 009, retain the UUID if the UJI batch is later purged.
    batch_id UUID NOT NULL,
    PRIMARY KEY (event_id,batch_id)
);
CREATE INDEX idx_audit_event_batches_lookup ON audit_event_batches(batch_id,event_id);
CREATE TRIGGER trg_audit_event_batches_immutable BEFORE UPDATE OR DELETE ON audit_event_batches
    FOR EACH ROW EXECUTE FUNCTION siris_reject_audit_mutation();
CREATE TRIGGER trg_audit_event_batches_no_truncate BEFORE TRUNCATE ON audit_event_batches
    FOR EACH STATEMENT EXECUTE FUNCTION siris_reject_audit_mutation();

CREATE OR REPLACE FUNCTION assert_audit_batch_scope() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM audit_events a JOIN import_batches b ON b.id=NEW.batch_id
        WHERE a.id=NEW.event_id AND a.warehouse_id=b.warehouse_id AND a.mode=b.mode
    ) THEN
        RAISE EXCEPTION 'Audit batch scope mismatch' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_audit_batch_scope BEFORE INSERT ON audit_event_batches
    FOR EACH ROW EXECUTE FUNCTION assert_audit_batch_scope();

DO $grants$
DECLARE grantee_name TEXT;
BEGIN
    FOR grantee_name IN SELECT DISTINCT r.rolname
        FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
        WHERE c.oid=to_regclass('audit_events') AND a.privilege_type='INSERT' AND r.rolname<>current_user
    LOOP
        EXECUTE format('GRANT SELECT,INSERT ON audit_event_batches TO %I',grantee_name);
        EXECUTE format('GRANT SELECT,INSERT,UPDATE ON evidence_upload_jobs,evidence_cleanup_claims TO %I',grantee_name);
        EXECUTE format('GRANT UPDATE (storage_state,verified_at) ON evidence TO %I',grantee_name);
    END LOOP;
END;
$grants$;

CREATE OR REPLACE FUNCTION protect_evidence_metadata() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE candidate evidence_upload_jobs%ROWTYPE;
BEGIN
    IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'Evidence has no ordinary delete operation' USING ERRCODE='55000';
    END IF;
    IF TG_OP='UPDATE' AND (
        ROW(OLD.id,OLD.stock_line_id,OLD.file_name,OLD.media_type,OLD.size_bytes,OLD.file_hash,
            OLD.private_storage_key,OLD.created_by,OLD.created_at)
        IS DISTINCT FROM
        ROW(NEW.id,NEW.stock_line_id,NEW.file_name,NEW.media_type,NEW.size_bytes,NEW.file_hash,
            NEW.private_storage_key,NEW.created_by,NEW.created_at)
    ) THEN
        RAISE EXCEPTION 'Evidence metadata is immutable' USING ERRCODE='55000';
    END IF;
    IF TG_OP='UPDATE' AND OLD.storage_state IN ('READY','FAILED')
       AND ROW(NEW.storage_state,NEW.verified_at) IS DISTINCT FROM ROW(OLD.storage_state,OLD.verified_at) THEN
        RAISE EXCEPTION 'Terminal evidence state is immutable' USING ERRCODE='55000';
    END IF;
    IF NEW.storage_state='LEGACY_UNVERIFIED' OR (TG_OP='UPDATE' AND OLD.storage_state='LEGACY_UNVERIFIED' AND NEW.storage_state='READY') THEN
        RETURN NEW;
    END IF;
    SELECT * INTO candidate FROM evidence_upload_jobs WHERE id=NEW.id;
    IF NOT FOUND OR candidate.state IS DISTINCT FROM NEW.storage_state OR candidate.stock_line_id IS DISTINCT FROM NEW.stock_line_id
       OR candidate.file_hash IS DISTINCT FROM NEW.file_hash OR candidate.actor_id IS DISTINCT FROM NEW.created_by
       OR candidate.id::text IS DISTINCT FROM NEW.private_storage_key
       OR candidate.size_bytes IS DISTINCT FROM NEW.size_bytes OR candidate.media_type IS DISTINCT FROM NEW.media_type THEN
        RAISE EXCEPTION 'Evidence metadata does not match the accepted job' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_evidence_metadata_guard BEFORE INSERT OR UPDATE OR DELETE ON evidence
    FOR EACH ROW EXECUTE FUNCTION protect_evidence_metadata();
