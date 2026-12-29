-- Forward-only UJI extension after draft 032.
ALTER TABLE case_actions DROP CONSTRAINT case_actions_action_check;
ALTER TABLE case_actions ADD CONSTRAINT case_actions_action_check CHECK (action IN (
    'OPEN','ASSIGN','REQUEST_RESPONSE','RESUME','START_RESOLUTION','SUBMIT_REVIEW','RETURN_TO_INVESTIGATION',
    'RESOLVE','REOPEN','CANCEL','RECORD_SUPPLIER_FOLLOW_UP'
));
CREATE TABLE reconciliation_assessment_revisions (
    correction_id UUID PRIMARY KEY REFERENCES correction_recompute_jobs(correction_id) ON DELETE RESTRICT,
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode='UJI'),
    cutoff_id UUID NOT NULL REFERENCES cutoff_contexts(id),
    stock_snapshot_id UUID NOT NULL REFERENCES stock_snapshots(id),
    count_session_id UUID NOT NULL REFERENCES count_sessions(id),
    pair_fingerprint CHAR(64) NOT NULL CHECK (pair_fingerprint ~ '^[a-f0-9]{64}$'),
    rules_version VARCHAR(64) NOT NULL,
    result JSONB NOT NULL CHECK (jsonb_typeof(result)='object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (correction_id,warehouse_id,mode) REFERENCES correction_requests(id,warehouse_id,mode)
);
CREATE INDEX idx_reconciliation_revision_scope ON reconciliation_assessment_revisions (warehouse_id,mode,cutoff_id,created_at DESC);
CREATE TRIGGER trg_preserve_reconciliation_assessment BEFORE UPDATE OR DELETE ON reconciliation_assessment_revisions
    FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();

CREATE TABLE case_action_evidence (
    case_id UUID NOT NULL,
    case_version INTEGER NOT NULL,
    evidence_id UUID NOT NULL REFERENCES evidence(id),
    PRIMARY KEY (case_id,case_version,evidence_id),
    FOREIGN KEY (case_id,case_version) REFERENCES case_actions(case_id,case_version)
);
CREATE TRIGGER trg_preserve_case_action_evidence BEFORE UPDATE OR DELETE ON case_action_evidence
    FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();
CREATE INDEX idx_resolution_case_reconciliation ON resolution_cases (reconciliation_line_id) WHERE reconciliation_line_id IS NOT NULL;

DO $grants$
DECLARE grantee_name text;
BEGIN
    FOR grantee_name IN
        SELECT DISTINCT r.rolname FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
        JOIN pg_roles r ON r.oid=acl.grantee
        WHERE c.oid=to_regclass('import_batches') AND acl.privilege_type='INSERT' AND r.rolname<>current_user
    LOOP
        EXECUTE format('GRANT SELECT,INSERT ON reconciliation_assessment_revisions,case_action_evidence,resolution_cases,case_actions TO %I',grantee_name);
        EXECUTE format('GRANT UPDATE (state,version,assignee_id,updated_at) ON resolution_cases TO %I',grantee_name);
    END LOOP;
END;
$grants$;
