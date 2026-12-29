-- Requires canonical 001–023 and draft 025–031. Forward-only UJI extension.
CREATE INDEX idx_correction_replacement_row ON correction_revisions (replacement_row_id) WHERE replacement_row_id IS NOT NULL;

CREATE FUNCTION siris_require_commitment_append_order() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM inbound_references i WHERE i.id=NEW.inbound_id AND i.mode='UJI')
       AND EXISTS (SELECT 1 FROM commitment_events e WHERE e.inbound_id=NEW.inbound_id AND e.event_at>NEW.event_at) THEN
        RAISE EXCEPTION 'Commitment event precedes the last recorded event'
            USING ERRCODE='23514', CONSTRAINT='ck_uji_commitment_append_order';
    END IF;
    RETURN NEW;
END;
$$;
-- This runs after trg_commitment_lifecycle from 021, which holds the inbound advisory lock.
CREATE TRIGGER trg_commitment_timestamp_order BEFORE INSERT ON commitment_events
    FOR EACH ROW EXECUTE FUNCTION siris_require_commitment_append_order();

CREATE TABLE receipt_inspections (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    inbound_id UUID NOT NULL,
    receipt_id UUID NOT NULL UNIQUE,
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode='UJI'),
    inspection_ref VARCHAR(128) NOT NULL CHECK (btrim(inspection_ref)<>''),
    evidence_ref VARCHAR(128) NOT NULL CHECK (btrim(evidence_ref)<>''),
    inspected_at TIMESTAMPTZ NOT NULL,
    inspected_quantity NUMERIC(20,6) NOT NULL CHECK (inspected_quantity>0 AND inspected_quantity<>'NaN'::numeric),
    good_quantity NUMERIC(20,6) NOT NULL CHECK (good_quantity>=0 AND good_quantity<>'NaN'::numeric),
    damaged_quantity NUMERIC(20,6) NOT NULL CHECK (damaged_quantity>=0 AND damaged_quantity<>'NaN'::numeric),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (warehouse_id,mode,inspection_ref),
    FOREIGN KEY (inbound_id,receipt_id) REFERENCES receiving_events(inbound_id,id),
    FOREIGN KEY (inbound_id,warehouse_id,mode) REFERENCES inbound_references(id,warehouse_id,mode),
    CHECK (good_quantity + damaged_quantity = inspected_quantity)
);

CREATE FUNCTION siris_check_receipt_inspection() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM receiving_events e
        JOIN staging_rows s ON s.id=e.source_row_id
        JOIN import_batches b ON b.id=s.batch_id AND b.kind='RECEIVING' AND b.mode=NEW.mode AND b.warehouse_id=NEW.warehouse_id
        WHERE e.id=NEW.receipt_id AND e.inbound_id=NEW.inbound_id AND e.supersedes_receiving_id IS NULL
          AND NEW.inspected_at>=e.received_at AND NEW.inspected_quantity<=e.received_quantity
          AND s.normalized_payload#>>'{inspection,inspection_ref}'=NEW.inspection_ref
          AND s.normalized_payload#>>'{inspection,evidence_ref}'=NEW.evidence_ref
          AND (s.normalized_payload#>>'{inspection,inspected_at}')::timestamptz=NEW.inspected_at
          AND (s.normalized_payload#>>'{inspection,inspected_quantity}')::numeric=NEW.inspected_quantity
          AND (s.normalized_payload#>>'{inspection,good_quantity}')::numeric=NEW.good_quantity
          AND (s.normalized_payload#>>'{inspection,damaged_quantity}')::numeric=NEW.damaged_quantity
    ) THEN
        RAISE EXCEPTION 'Receipt inspection source mismatch' USING ERRCODE='23514', CONSTRAINT='ck_receipt_inspection_source';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_validate_receipt_inspection BEFORE INSERT ON receipt_inspections
    FOR EACH ROW EXECUTE FUNCTION siris_check_receipt_inspection();

ALTER TABLE work_order_materials ADD CONSTRAINT uq_work_order_material_scope_id UNIQUE (id,warehouse_id,data_status);
CREATE TABLE work_order_material_provenance (
    work_order_material_id UUID PRIMARY KEY,
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode='UJI'),
    source_batch_id UUID NOT NULL,
    source_row_id UUID NOT NULL UNIQUE,
    inbound_id UUID,
    FOREIGN KEY (work_order_material_id,warehouse_id,mode) REFERENCES work_order_materials(id,warehouse_id,data_status),
    FOREIGN KEY (source_batch_id,warehouse_id,mode) REFERENCES import_batches(id,warehouse_id,mode),
    FOREIGN KEY (source_row_id,source_batch_id) REFERENCES staging_rows(id,batch_id),
    FOREIGN KEY (inbound_id,warehouse_id,mode) REFERENCES inbound_references(id,warehouse_id,mode)
);

CREATE FUNCTION siris_check_work_order_provenance() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM work_order_materials w JOIN materials m ON m.id=w.material_id AND m.mode=NEW.mode
        JOIN staging_rows s ON s.id=NEW.source_row_id AND s.component='wo'
        JOIN import_batches b ON b.id=NEW.source_batch_id AND b.kind='STOCK'
        LEFT JOIN inbound_references i ON i.id=NEW.inbound_id
        WHERE w.id=NEW.work_order_material_id AND s.normalized_payload->>'work_order_ref'=w.work_order_ref
          AND s.normalized_payload->>'material_code'=m.code AND s.normalized_payload->>'uom'=w.uom
          AND (s.normalized_payload->>'required_quantity')::numeric=w.required_quantity
          AND ((NEW.inbound_id IS NULL AND s.normalized_payload->>'inbound_source_ref' IS NULL)
            OR (i.material_id=w.material_id AND i.uom=w.uom AND i.source_ref=s.normalized_payload->>'inbound_source_ref'))
    ) THEN
        RAISE EXCEPTION 'Work order provenance mismatch' USING ERRCODE='23514', CONSTRAINT='ck_work_order_provenance_scope';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_check_work_order_provenance BEFORE INSERT ON work_order_material_provenance
    FOR EACH ROW EXECUTE FUNCTION siris_check_work_order_provenance();

CREATE TABLE inbound_assessment_revisions (
    correction_id UUID PRIMARY KEY REFERENCES correction_recompute_jobs(correction_id) ON DELETE RESTRICT,
    inbound_id UUID NOT NULL,
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode='UJI'),
    correction_version INTEGER NOT NULL CHECK (correction_version>0),
    effective_at TIMESTAMPTZ NOT NULL,
    as_of DATE NOT NULL,
    rules_version VARCHAR(64) NOT NULL,
    assessment JSONB NOT NULL CHECK (jsonb_typeof(assessment)='object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (correction_id,warehouse_id,mode) REFERENCES correction_requests(id,warehouse_id,mode),
    FOREIGN KEY (inbound_id,warehouse_id,mode) REFERENCES inbound_references(id,warehouse_id,mode)
);
CREATE INDEX idx_inbound_assessment_history ON inbound_assessment_revisions (inbound_id,effective_at DESC,correction_id);

CREATE FUNCTION siris_preserve_inbound_observation() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Inbound observations are append-only' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER trg_preserve_receipt_inspection BEFORE UPDATE OR DELETE ON receipt_inspections
    FOR EACH ROW EXECUTE FUNCTION siris_preserve_inbound_observation();
CREATE TRIGGER trg_preserve_work_order_provenance BEFORE UPDATE OR DELETE ON work_order_material_provenance
    FOR EACH ROW EXECUTE FUNCTION siris_preserve_inbound_observation();
CREATE TRIGGER trg_preserve_inbound_assessment BEFORE UPDATE OR DELETE ON inbound_assessment_revisions
    FOR EACH ROW EXECUTE FUNCTION siris_preserve_inbound_observation();

CREATE INDEX idx_case_inbound_lookup ON resolution_cases (warehouse_id,mode,inbound_id) WHERE inbound_id IS NOT NULL;

DO $grants$
DECLARE grantee_name text;
BEGIN
    FOR grantee_name IN
        SELECT DISTINCT r.rolname
        FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
        JOIN pg_roles r ON r.oid=acl.grantee
        WHERE c.oid=to_regclass('import_batches') AND acl.privilege_type='INSERT' AND r.rolname<>current_user
    LOOP
        EXECUTE format('GRANT SELECT,INSERT ON receipt_inspections,work_order_material_provenance,inbound_assessment_revisions,work_order_materials TO %I', grantee_name);
        EXECUTE format('GRANT UPDATE (status,attempts,available_at,lease_until,finished_at,failure_code) ON correction_recompute_jobs TO %I', grantee_name);
    END LOOP;
END;
$grants$;
