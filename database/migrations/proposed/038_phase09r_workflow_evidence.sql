-- Workflow attachments can exist without a receiving event or inventory line.
ALTER TABLE evidence
    ADD COLUMN supplier_case_id UUID REFERENCES resolution_cases(id),
    ADD COLUMN recommendation_id UUID REFERENCES management_recommendations(id),
    DROP CONSTRAINT ck_evidence_one_target,
    ADD CONSTRAINT ck_evidence_one_target CHECK (
        num_nonnulls(stock_line_id,count_line_id,receipt_id,supplier_case_id,recommendation_id)=1
    );

ALTER TABLE evidence_upload_jobs
    ALTER COLUMN batch_id DROP NOT NULL,
    ADD COLUMN supplier_case_id UUID REFERENCES resolution_cases(id),
    ADD COLUMN recommendation_id UUID REFERENCES management_recommendations(id),
    DROP CONSTRAINT ck_evidence_job_one_target,
    ADD CONSTRAINT ck_evidence_job_one_target CHECK (
        num_nonnulls(stock_line_id,count_line_id,receipt_id,supplier_case_id,recommendation_id)=1
        AND (batch_id IS NULL) = (num_nonnulls(supplier_case_id,recommendation_id)=1)
    );

CREATE INDEX idx_evidence_supplier_case ON evidence(supplier_case_id,created_at DESC,id DESC)
    WHERE supplier_case_id IS NOT NULL;
CREATE INDEX idx_evidence_recommendation ON evidence(recommendation_id,created_at DESC,id DESC)
    WHERE recommendation_id IS NOT NULL;

CREATE VIEW uji_workflow_evidence_target_scope AS
    SELECT 'CASE'::text AS target_kind,id AS target_id,warehouse_id
    FROM resolution_cases WHERE mode='UJI' AND issue IN ('DELIVERY_DELAY','QUANTITY_MISMATCH','DAMAGE')
    UNION ALL
    SELECT 'RECOMMENDATION',id,warehouse_id FROM management_recommendations WHERE mode='UJI';

DROP TRIGGER trg_evidence_job_scope ON evidence_upload_jobs;
CREATE OR REPLACE FUNCTION assert_evidence_job_scope() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='UPDATE' AND
        ROW(NEW.stock_line_id,NEW.count_line_id,NEW.receipt_id,NEW.supplier_case_id,NEW.recommendation_id,NEW.batch_id,NEW.warehouse_id)
        IS DISTINCT FROM
        ROW(OLD.stock_line_id,OLD.count_line_id,OLD.receipt_id,OLD.supplier_case_id,OLD.recommendation_id,OLD.batch_id,OLD.warehouse_id)
    THEN
        RAISE EXCEPTION 'Evidence target is immutable' USING ERRCODE='55000';
    END IF;
    IF NEW.batch_id IS NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM uji_workflow_evidence_target_scope t WHERE t.warehouse_id=NEW.warehouse_id
              AND ((t.target_kind='CASE' AND t.target_id=NEW.supplier_case_id)
                OR (t.target_kind='RECOMMENDATION' AND t.target_id=NEW.recommendation_id))
        ) THEN
            RAISE EXCEPTION 'Workflow evidence job target is out of scope' USING ERRCODE='23514';
        END IF;
    ELSIF NOT EXISTS (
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

CREATE TRIGGER trg_evidence_job_scope
    BEFORE INSERT OR UPDATE OF stock_line_id,count_line_id,receipt_id,supplier_case_id,recommendation_id,batch_id,warehouse_id
    ON evidence_upload_jobs FOR EACH ROW EXECUTE FUNCTION assert_evidence_job_scope();

CREATE OR REPLACE FUNCTION protect_evidence_metadata() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE candidate evidence_upload_jobs%ROWTYPE;
BEGIN
    IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'Evidence has no ordinary delete operation' USING ERRCODE='55000';
    END IF;
    IF TG_OP='UPDATE' AND (
        ROW(OLD.id,OLD.stock_line_id,OLD.count_line_id,OLD.receipt_id,OLD.supplier_case_id,OLD.recommendation_id,
            OLD.file_name,OLD.media_type,OLD.size_bytes,OLD.file_hash,OLD.private_storage_key,OLD.created_by,OLD.created_at)
        IS DISTINCT FROM
        ROW(NEW.id,NEW.stock_line_id,NEW.count_line_id,NEW.receipt_id,NEW.supplier_case_id,NEW.recommendation_id,
            NEW.file_name,NEW.media_type,NEW.size_bytes,NEW.file_hash,NEW.private_storage_key,NEW.created_by,NEW.created_at)
    ) THEN
        RAISE EXCEPTION 'Evidence metadata is immutable' USING ERRCODE='55000';
    END IF;
    IF TG_OP='UPDATE' AND OLD.storage_state IN ('READY','FAILED')
       AND ROW(NEW.storage_state,NEW.verified_at) IS DISTINCT FROM ROW(OLD.storage_state,OLD.verified_at) THEN
        RAISE EXCEPTION 'Terminal evidence state is immutable' USING ERRCODE='55000';
    END IF;
    IF (NEW.storage_state='LEGACY_UNVERIFIED' AND NEW.stock_line_id IS NOT NULL)
       OR (TG_OP='UPDATE' AND OLD.storage_state='LEGACY_UNVERIFIED' AND NEW.storage_state='READY') THEN
        RETURN NEW;
    END IF;
    SELECT * INTO candidate FROM evidence_upload_jobs WHERE id=NEW.id;
    IF NOT FOUND OR candidate.state IS DISTINCT FROM NEW.storage_state OR candidate.stock_line_id IS DISTINCT FROM NEW.stock_line_id
       OR candidate.count_line_id IS DISTINCT FROM NEW.count_line_id OR candidate.receipt_id IS DISTINCT FROM NEW.receipt_id
       OR candidate.supplier_case_id IS DISTINCT FROM NEW.supplier_case_id OR candidate.recommendation_id IS DISTINCT FROM NEW.recommendation_id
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
        SELECT 1 FROM evidence e WHERE e.id=NEW.evidence_id AND e.storage_state='READY' AND (
          EXISTS (
            SELECT 1 FROM uji_evidence_target_scope t WHERE t.warehouse_id=NEW.warehouse_id AND
                 ((t.target_kind='STOCK' AND t.target_id=e.stock_line_id)
               OR (t.target_kind='COUNT' AND t.target_id=e.count_line_id)
               OR (t.target_kind='RECEIPT' AND t.target_id=e.receipt_id))
              AND (NEW.damage_report_id IS NULL OR EXISTS (
                  SELECT 1 FROM damage_reports d WHERE d.id=NEW.damage_report_id AND d.receipt_id=e.receipt_id
              ))
          )
          OR EXISTS (
            SELECT 1 FROM evidence_upload_jobs j WHERE j.id=e.id AND j.warehouse_id=NEW.warehouse_id AND (
              (e.recommendation_id IS NOT NULL AND e.recommendation_id=NEW.recommendation_id)
              OR (e.supplier_case_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM resolution_cases c WHERE c.id=e.supplier_case_id
                  AND (c.id=NEW.case_id OR c.damage_report_id=NEW.damage_report_id OR EXISTS (
                    SELECT 1 FROM supplier_return_tracks r WHERE r.id=NEW.return_id AND r.damage_report_id=c.damage_report_id
                  ))
              ))
            )
          )
        )
    ) THEN
        RAISE EXCEPTION 'Workflow evidence is unavailable or out of scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION siris_check_workflow_action_evidence() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    item evidence%ROWTYPE;
BEGIN
    SELECT * INTO item FROM evidence WHERE id=NEW.evidence_id;
    IF (item.supplier_case_id IS NOT NULL OR item.recommendation_id IS NOT NULL) AND (
        item.storage_state<>'READY' OR NOT COALESCE(
            CASE TG_TABLE_NAME
              WHEN 'case_action_evidence' THEN item.supplier_case_id=(to_jsonb(NEW)->>'case_id')::uuid
              WHEN 'recommendation_action_evidence' THEN item.recommendation_id=(to_jsonb(NEW)->>'recommendation_id')::uuid
            END, false
        )
    ) THEN
        RAISE EXCEPTION 'Workflow evidence action target does not match' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_case_action_workflow_evidence_scope BEFORE INSERT ON case_action_evidence
    FOR EACH ROW EXECUTE FUNCTION siris_check_workflow_action_evidence();
CREATE TRIGGER trg_recommendation_action_workflow_evidence_scope BEFORE INSERT ON recommendation_action_evidence
    FOR EACH ROW EXECUTE FUNCTION siris_check_workflow_action_evidence();

DO $grants$
DECLARE grantee_name text;
BEGIN
    FOR grantee_name IN SELECT DISTINCT r.rolname FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
        JOIN pg_roles r ON r.oid=acl.grantee WHERE c.oid=to_regclass('audit_events')
        AND acl.privilege_type='INSERT' AND r.rolname<>current_user
    LOOP
        EXECUTE format('GRANT SELECT ON uji_workflow_evidence_target_scope TO %I',grantee_name);
    END LOOP;
END;
$grants$;
