-- Private evidence uses the same upload/finalize queue with exactly one scoped target.
ALTER TABLE evidence ALTER COLUMN stock_line_id DROP NOT NULL,
    ADD COLUMN count_line_id UUID REFERENCES count_lines(id),
    ADD COLUMN receipt_id UUID REFERENCES receiving_events(id),
    ADD CONSTRAINT ck_evidence_one_target CHECK (num_nonnulls(stock_line_id,count_line_id,receipt_id)=1);
ALTER TABLE evidence_upload_jobs ALTER COLUMN stock_line_id DROP NOT NULL,
    ADD COLUMN count_line_id UUID REFERENCES count_lines(id),
    ADD COLUMN receipt_id UUID REFERENCES receiving_events(id),
    ADD CONSTRAINT ck_evidence_job_one_target CHECK (num_nonnulls(stock_line_id,count_line_id,receipt_id)=1);

CREATE VIEW uji_evidence_target_scope AS
    SELECT 'STOCK'::text AS target_kind,l.id AS target_id,b.warehouse_id,b.id AS batch_id,s.id AS parent_id,
           l.material_id,l.uom
    FROM stock_lines l JOIN stock_snapshots s ON s.id=l.snapshot_id
    JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id AND b.kind='STOCK'
    JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
    JOIN staging_rows r ON r.id=l.source_row_id AND r.batch_id=b.id
    JOIN materials m ON m.id=l.material_id AND m.mode=b.mode
    WHERE b.mode='UJI' AND b.status='COMMITTED'
    UNION ALL
    SELECT 'COUNT',l.id,b.warehouse_id,b.id,s.id,l.material_id,l.uom
    FROM count_lines l JOIN count_sessions s ON s.id=l.session_id
    JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id AND b.kind='COUNT'
    JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
    JOIN staging_rows r ON r.id=l.source_row_id AND r.batch_id=b.id
    JOIN materials m ON m.id=l.material_id AND m.mode=b.mode
    WHERE b.mode='UJI' AND b.status='COMMITTED'
    UNION ALL
    SELECT 'RECEIPT',e.id,i.warehouse_id,b.id,i.id,i.material_id,e.uom
    FROM receiving_events e JOIN inbound_references i ON i.id=e.inbound_id AND i.mode='UJI'
    JOIN staging_rows r ON r.id=e.source_row_id
    JOIN import_batches b ON b.id=r.batch_id AND b.warehouse_id=i.warehouse_id AND b.mode=i.mode AND b.kind='RECEIVING'
    WHERE b.status='COMMITTED' AND (NOT e.is_closing OR e.received_quantity>0);

DROP TRIGGER trg_evidence_job_scope ON evidence_upload_jobs;
CREATE OR REPLACE FUNCTION assert_evidence_job_scope() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='UPDATE' AND ROW(NEW.stock_line_id,NEW.count_line_id,NEW.receipt_id,NEW.batch_id,NEW.warehouse_id)
        IS DISTINCT FROM ROW(OLD.stock_line_id,OLD.count_line_id,OLD.receipt_id,OLD.batch_id,OLD.warehouse_id) THEN
        RAISE EXCEPTION 'Evidence target is immutable' USING ERRCODE='55000';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM uji_evidence_target_scope t
        WHERE t.warehouse_id=NEW.warehouse_id AND t.batch_id=NEW.batch_id AND
             ((t.target_kind='STOCK' AND t.target_id=NEW.stock_line_id)
           OR (t.target_kind='COUNT' AND t.target_id=NEW.count_line_id)
           OR (t.target_kind='RECEIPT' AND t.target_id=NEW.receipt_id))
    ) THEN
        RAISE EXCEPTION 'Evidence job target is out of scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_evidence_job_scope BEFORE INSERT OR UPDATE OF stock_line_id,count_line_id,receipt_id,batch_id,warehouse_id
    ON evidence_upload_jobs FOR EACH ROW EXECUTE FUNCTION assert_evidence_job_scope();

CREATE OR REPLACE FUNCTION protect_evidence_metadata() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE candidate evidence_upload_jobs%ROWTYPE;
BEGIN
    IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'Evidence has no ordinary delete operation' USING ERRCODE='55000';
    END IF;
    IF TG_OP='UPDATE' AND (
        ROW(OLD.id,OLD.stock_line_id,OLD.count_line_id,OLD.receipt_id,OLD.file_name,OLD.media_type,OLD.size_bytes,OLD.file_hash,
            OLD.private_storage_key,OLD.created_by,OLD.created_at)
        IS DISTINCT FROM
        ROW(NEW.id,NEW.stock_line_id,NEW.count_line_id,NEW.receipt_id,NEW.file_name,NEW.media_type,NEW.size_bytes,NEW.file_hash,
            NEW.private_storage_key,NEW.created_by,NEW.created_at)
    ) THEN
        RAISE EXCEPTION 'Evidence metadata is immutable' USING ERRCODE='55000';
    END IF;
    IF TG_OP='UPDATE' AND OLD.storage_state IN ('READY','FAILED')
       AND ROW(NEW.storage_state,NEW.verified_at) IS DISTINCT FROM ROW(OLD.storage_state,OLD.verified_at) THEN
        RAISE EXCEPTION 'Terminal evidence state is immutable' USING ERRCODE='55000';
    END IF;
    IF NEW.storage_state='LEGACY_UNVERIFIED' AND NEW.stock_line_id IS NOT NULL OR (TG_OP='UPDATE' AND OLD.storage_state='LEGACY_UNVERIFIED' AND NEW.storage_state='READY') THEN
        RETURN NEW;
    END IF;
    SELECT * INTO candidate FROM evidence_upload_jobs WHERE id=NEW.id;
    IF NOT FOUND OR candidate.state IS DISTINCT FROM NEW.storage_state OR candidate.stock_line_id IS DISTINCT FROM NEW.stock_line_id
       OR candidate.count_line_id IS DISTINCT FROM NEW.count_line_id OR candidate.receipt_id IS DISTINCT FROM NEW.receipt_id
       OR candidate.file_hash IS DISTINCT FROM NEW.file_hash OR candidate.actor_id IS DISTINCT FROM NEW.created_by
       OR candidate.id::text IS DISTINCT FROM NEW.private_storage_key
       OR candidate.size_bytes IS DISTINCT FROM NEW.size_bytes OR candidate.media_type IS DISTINCT FROM NEW.media_type THEN
        RAISE EXCEPTION 'Evidence metadata does not match the accepted job' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION siris_check_workflow_evidence() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.mode<>'UJI' OR NOT EXISTS (
        SELECT 1 FROM evidence e JOIN uji_evidence_target_scope t ON
             ((t.target_kind='STOCK' AND t.target_id=e.stock_line_id)
           OR (t.target_kind='COUNT' AND t.target_id=e.count_line_id)
           OR (t.target_kind='RECEIPT' AND t.target_id=e.receipt_id))
        WHERE e.id=NEW.evidence_id AND e.storage_state='READY' AND t.warehouse_id=NEW.warehouse_id
          AND (NEW.damage_report_id IS NULL OR EXISTS (
              SELECT 1 FROM damage_reports d WHERE d.id=NEW.damage_report_id AND d.receipt_id=e.receipt_id
          ))
    ) THEN
        RAISE EXCEPTION 'Workflow evidence is unavailable or out of scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;

DO $grants$
DECLARE grantee_name text;
BEGIN
    FOR grantee_name IN SELECT DISTINCT r.rolname FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
        JOIN pg_roles r ON r.oid=acl.grantee WHERE c.oid=to_regclass('audit_events')
        AND acl.privilege_type='INSERT' AND r.rolname<>current_user
    LOOP
        EXECUTE format('GRANT SELECT ON uji_evidence_target_scope TO %I',grantee_name);
    END LOOP;
END;
$grants$;
