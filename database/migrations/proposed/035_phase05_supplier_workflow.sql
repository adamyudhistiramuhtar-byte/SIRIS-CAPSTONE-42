-- v2 supplier and inspection workflows, requires draft 034.
ALTER TABLE case_actions DROP CONSTRAINT case_actions_action_check;
ALTER TABLE case_actions ADD CONSTRAINT case_actions_action_check CHECK (action IN (
    'OPEN','ASSIGN','REQUEST_RESPONSE','RESUME','START_RESOLUTION','SUBMIT_REVIEW','RETURN_TO_INVESTIGATION',
    'RESOLVE','REOPEN','CANCEL','RECORD_SUPPLIER_FOLLOW_UP','DAMAGE_REPORT','DAMAGE_REVISE','DISPOSITION',
    'RETURN_TRACK','EXECUTE_DISPOSITION','PHYSICAL_VERIFICATION'
));
ALTER TABLE case_actions ADD COLUMN review_lane TEXT CHECK (review_lane IN ('PHYSICAL','EVALUATION'));

CREATE UNIQUE INDEX uq_damage_report_receipt ON damage_reports(receipt_id);
CREATE UNIQUE INDEX uq_return_disposition ON supplier_return_tracks(damage_report_id,disposition_version);
ALTER TABLE recommendation_actions DROP CONSTRAINT recommendation_actions_action_check;
ALTER TABLE recommendation_actions ADD CONSTRAINT recommendation_actions_action_check
    CHECK (action IN ('ASSIGN','START','SUBMIT_RESOLUTION','VERIFY','RETURN'));
CREATE TABLE recommendation_action_evidence (
    recommendation_id UUID NOT NULL,
    version INTEGER NOT NULL,
    evidence_id UUID NOT NULL REFERENCES evidence(id),
    PRIMARY KEY (recommendation_id,version,evidence_id),
    FOREIGN KEY (recommendation_id,version) REFERENCES recommendation_actions(recommendation_id,version)
);
CREATE TRIGGER trg_recommendation_action_evidence_immutable BEFORE UPDATE OR DELETE ON recommendation_action_evidence
    FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();

CREATE TABLE damage_report_revisions (
  damage_report_id UUID NOT NULL REFERENCES damage_reports(id), revision INTEGER NOT NULL CHECK (revision>0),
  damaged_quantity NUMERIC(20,6) NOT NULL CHECK (damaged_quantity>0 AND damaged_quantity<>'NaN'::numeric),
  condition TEXT NOT NULL, quarantine_reference VARCHAR(128), occurred_at TIMESTAMPTZ NOT NULL,
  actor_id UUID NOT NULL REFERENCES users(id), reason TEXT NOT NULL,
  PRIMARY KEY (damage_report_id,revision)
);
CREATE TABLE damage_executions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  damage_report_id UUID NOT NULL, disposition_version INTEGER NOT NULL,
  performed_by UUID NOT NULL REFERENCES users(id), execution_reference VARCHAR(128) NOT NULL,
  quantity NUMERIC(20,6) NOT NULL CHECK (quantity>0 AND quantity<>'NaN'::numeric), uom VARCHAR(32) NOT NULL,
  executed_at TIMESTAMPTZ NOT NULL, condition TEXT NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (damage_report_id,disposition_version,execution_reference),
  UNIQUE (id,damage_report_id,disposition_version),
  FOREIGN KEY (damage_report_id,disposition_version) REFERENCES disposition_versions(damage_report_id,version)
);
ALTER TABLE damage_verifications ADD COLUMN execution_id UUID, ADD COLUMN condition TEXT,
  ADD CONSTRAINT fk_damage_verification_execution FOREIGN KEY (execution_id,damage_report_id,disposition_version)
    REFERENCES damage_executions(id,damage_report_id,disposition_version);
CREATE UNIQUE INDEX uq_damage_verification_decision ON damage_verifications(damage_report_id,disposition_version)
  WHERE outcome='VERIFIED';

ALTER TABLE workflow_outbox ADD COLUMN recommendation_id UUID,
  ADD CONSTRAINT fk_workflow_recommendation_scope FOREIGN KEY (recommendation_id,warehouse_id,mode)
  REFERENCES management_recommendations(id,warehouse_id,mode);
DO $old$
DECLARE constraint_name text;
BEGIN
  FOR constraint_name IN SELECT conname FROM pg_constraint
      WHERE conrelid='workflow_outbox'::regclass AND (pg_get_constraintdef(oid) LIKE 'CHECK ((num_nonnulls(batch_id,%'
        OR pg_get_constraintdef(oid) LIKE 'UNIQUE NULLS NOT DISTINCT (warehouse_id, mode, batch_id,%')
  LOOP
    EXECUTE format('ALTER TABLE workflow_outbox DROP CONSTRAINT %I',constraint_name);
  END LOOP;
END;
$old$;
ALTER TABLE workflow_outbox
   ADD CONSTRAINT ck_workflow_subject_v2 CHECK (num_nonnulls(batch_id,case_id,correction_id,account_id,recommendation_id)=1),
   ADD CONSTRAINT uq_workflow_subject_v2 UNIQUE NULLS NOT DISTINCT
     (warehouse_id,mode,batch_id,case_id,correction_id,account_id,recommendation_id,subject_version);

CREATE OR REPLACE FUNCTION siris_check_workflow_outbox_event() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF ROW(NEW.id, NEW.warehouse_id, NEW.mode, NEW.audit_event_id, NEW.batch_id, NEW.case_id,
               NEW.correction_id, NEW.account_id, NEW.recommendation_id, NEW.subject_version, NEW.occurred_at, NEW.created_at)
            IS DISTINCT FROM ROW(OLD.id, OLD.warehouse_id, OLD.mode, OLD.audit_event_id, OLD.batch_id, OLD.case_id,
                                 OLD.correction_id, OLD.account_id, OLD.recommendation_id, OLD.subject_version, OLD.occurred_at, OLD.created_at) THEN
            RAISE EXCEPTION 'Workflow event identity is immutable' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM audit_events a
        WHERE a.id = NEW.audit_event_id AND a.warehouse_id = NEW.warehouse_id AND a.mode = NEW.mode
          AND a.outcome = 'SUCCESS'
          AND ((NEW.batch_id IS NOT NULL AND a.action = 'import.commit' AND a.batch_id = NEW.batch_id)
            OR (NEW.case_id IS NOT NULL AND a.action LIKE 'case.%' AND a.context_safe->>'case_id'=NEW.case_id::text
                AND a.context_safe->>'case_version'=NEW.subject_version::text)
            OR (NEW.recommendation_id IS NOT NULL AND a.action LIKE 'recommendation.%'
                AND a.context_safe->>'recommendation_id'=NEW.recommendation_id::text
                AND a.context_safe->>'recommendation_version'=NEW.subject_version::text)
            OR (NEW.correction_id IS NOT NULL AND a.action IN ('correction.request', 'correction.revise', 'correction.review', 'correction.apply', 'correction.cancel')
                AND a.context_safe->>'correction_id' = NEW.correction_id::text
                AND a.context_safe->>'correction_version' = NEW.subject_version::text)
            OR (NEW.account_id IS NOT NULL AND a.action IN (
                    'account.create', 'account.access.update', 'account.reset', 'account.permission.update', 'account.bootstrap')
                AND a.context_safe->>'account_id' = NEW.account_id::text
                AND a.context_safe->>'access_version' = NEW.subject_version::text))
    ) THEN
        RAISE EXCEPTION 'Workflow event requires matching success audit' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_immutable_damage_revision BEFORE UPDATE OR DELETE ON damage_report_revisions
  FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();
CREATE TRIGGER trg_immutable_damage_execution BEFORE UPDATE OR DELETE ON damage_executions
  FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();

DO $grants$
DECLARE grantee_name text;
BEGIN
  FOR grantee_name IN SELECT DISTINCT r.rolname FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
    JOIN pg_roles r ON r.oid=acl.grantee WHERE c.oid=to_regclass('import_batches')
    AND acl.privilege_type='INSERT' AND r.rolname<>current_user
  LOOP
    EXECUTE format('GRANT SELECT,INSERT ON damage_reports,damage_report_revisions,damage_executions,disposition_versions,supplier_case_contacts,
      supplier_return_tracks,supplier_return_actions,damage_verifications,management_recommendations,recommendation_actions,
      recommendation_action_evidence,workflow_evidence_links TO %I',grantee_name);
    EXECUTE format('GRANT UPDATE (state,version,condition,quarantine_reference,damaged_quantity,occurred_at,updated_at) ON damage_reports TO %I',grantee_name);
    EXECUTE format('GRANT UPDATE (state,version,updated_at) ON supplier_return_tracks,management_recommendations TO %I',grantee_name);
    EXECUTE format('GRANT UPDATE (due_at) ON resolution_cases TO %I',grantee_name);
  END LOOP;
END;
$grants$;
