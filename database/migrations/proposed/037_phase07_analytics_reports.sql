-- Approved scorecard policies, reproducible report artifacts and lineage.
ALTER TABLE supplier_kpi_policies
  ADD COLUMN id UUID NOT NULL DEFAULT uuid_generate_v4(),
  ADD COLUMN target_score NUMERIC(8,6) CHECK (target_score BETWEEN 0 AND 1),
  ADD CONSTRAINT uq_supplier_kpi_policy_id UNIQUE (id,warehouse_id,mode);
ALTER TABLE workflow_outbox ADD COLUMN kpi_policy_id UUID,
  DROP CONSTRAINT ck_workflow_subject_v3,DROP CONSTRAINT uq_workflow_subject_v3,
  ADD CONSTRAINT fk_workflow_kpi_policy FOREIGN KEY (kpi_policy_id,warehouse_id,mode)
    REFERENCES supplier_kpi_policies(id,warehouse_id,mode);
ALTER TABLE workflow_outbox ADD CONSTRAINT ck_workflow_subject_v4 CHECK (
  num_nonnulls(batch_id,case_id,correction_id,account_id,recommendation_id,reconciliation_run_id,kpi_policy_id)=1
), ADD CONSTRAINT uq_workflow_subject_v4 UNIQUE NULLS NOT DISTINCT
  (warehouse_id,mode,batch_id,case_id,correction_id,account_id,recommendation_id,reconciliation_run_id,kpi_policy_id,subject_version);

CREATE FUNCTION siris_validate_kpi_approval() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE candidate supplier_kpi_policies%ROWTYPE;
BEGIN
  IF NEW.decision<>'APPROVED' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('supplier-kpi:'||NEW.warehouse_id::text));
  SELECT * INTO candidate FROM supplier_kpi_policies WHERE warehouse_id=NEW.warehouse_id
    AND mode=NEW.mode AND version=NEW.policy_version;
  IF NOT FOUND OR candidate.target_score IS NULL OR candidate.effective_until IS NULL THEN
    RAISE EXCEPTION 'Approved KPI target and finite effective period required' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
     SELECT 1 FROM supplier_kpi_policies p JOIN supplier_kpi_policy_decisions d ON
        d.warehouse_id=p.warehouse_id AND d.mode=p.mode AND d.policy_version=p.version AND d.decision='APPROVED'
     WHERE p.warehouse_id=NEW.warehouse_id AND p.mode=NEW.mode
        AND tstzrange(p.effective_from,p.effective_until,'[)') && tstzrange(candidate.effective_from,candidate.effective_until,'[)')
  ) THEN
    RAISE EXCEPTION 'Approved KPI periods cannot overlap' USING ERRCODE='23514', CONSTRAINT='ck_kpi_effective_overlap';
  END IF;
  IF (SELECT COALESCE(sum(x.weight),0) FROM supplier_kpi_policy_components c JOIN analytics_config_revisions x
        ON x.warehouse_id=c.warehouse_id AND x.mode=c.mode AND x.metric_code=c.metric_code AND x.revision=c.config_revision
        WHERE c.warehouse_id=NEW.warehouse_id AND c.mode=NEW.mode AND c.policy_version=NEW.policy_version)<>1 THEN
    RAISE EXCEPTION 'KPI component weights must sum to one' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM supplier_kpi_policy_categories WHERE warehouse_id=NEW.warehouse_id
      AND mode=NEW.mode AND policy_version=NEW.policy_version AND maximum_score=1)
    OR EXISTS (SELECT 1 FROM (
      SELECT minimum_score,lag(maximum_score,1,0::numeric) OVER (ORDER BY minimum_score,category_code) AS previous
      FROM supplier_kpi_policy_categories WHERE warehouse_id=NEW.warehouse_id AND mode=NEW.mode AND policy_version=NEW.policy_version
    ) r WHERE r.minimum_score<>r.previous) THEN
    RAISE EXCEPTION 'KPI categories must cover the score without gaps or overlaps' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_policy_validate_approval BEFORE INSERT ON supplier_kpi_policy_decisions
  FOR EACH ROW EXECUTE FUNCTION siris_validate_kpi_approval();

CREATE TABLE management_report_snapshots (
   id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), warehouse_id UUID NOT NULL REFERENCES warehouses(id),
   mode VARCHAR(16) NOT NULL CHECK (mode='UJI'), created_by UUID NOT NULL REFERENCES users(id),
   report_kind TEXT NOT NULL CHECK (report_kind IN ('SUPPLIER','INVENTORY')),
   filters JSONB NOT NULL CHECK (jsonb_typeof(filters)='object'),
   data JSONB NOT NULL CHECK (jsonb_typeof(data)='object'), fingerprint CHAR(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
   created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), UNIQUE (id,warehouse_id,mode)
);
CREATE INDEX idx_management_report_scope ON management_report_snapshots(warehouse_id,mode,created_at DESC,id DESC);
CREATE TABLE supplier_scorecard_findings (
   id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), report_id UUID NOT NULL, warehouse_id UUID NOT NULL,
   mode VARCHAR(16) NOT NULL CHECK (mode='UJI'), supplier_code VARCHAR(128) NOT NULL,
   policy_version INTEGER NOT NULL, score NUMERIC(8,6) NOT NULL CHECK (score BETWEEN 0 AND 1),
   target NUMERIC(8,6) NOT NULL CHECK (target BETWEEN 0 AND 1),
   UNIQUE (report_id,supplier_code),
   FOREIGN KEY (report_id,warehouse_id,mode) REFERENCES management_report_snapshots(id,warehouse_id,mode),
   FOREIGN KEY (warehouse_id,mode,policy_version) REFERENCES supplier_kpi_policies(warehouse_id,mode,version)
);
CREATE TRIGGER trg_immutable_management_report BEFORE UPDATE OR DELETE ON management_report_snapshots
  FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();
CREATE TRIGGER trg_immutable_supplier_finding BEFORE UPDATE OR DELETE ON supplier_scorecard_findings
  FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();

CREATE OR REPLACE FUNCTION siris_check_workflow_outbox_event() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF ROW(NEW.id, NEW.warehouse_id, NEW.mode, NEW.audit_event_id, NEW.batch_id, NEW.case_id,
               NEW.correction_id, NEW.account_id, NEW.recommendation_id, NEW.reconciliation_run_id, NEW.kpi_policy_id, NEW.subject_version, NEW.occurred_at, NEW.created_at)
            IS DISTINCT FROM ROW(OLD.id, OLD.warehouse_id, OLD.mode, OLD.audit_event_id, OLD.batch_id, OLD.case_id,
                                 OLD.correction_id, OLD.account_id, OLD.recommendation_id, OLD.reconciliation_run_id, OLD.kpi_policy_id, OLD.subject_version, OLD.occurred_at, OLD.created_at) THEN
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
            OR (NEW.kpi_policy_id IS NOT NULL AND a.action IN ('kpi.propose','kpi.decide')
                AND a.context_safe->>'policy_id'=NEW.kpi_policy_id::text
                AND a.context_safe->>'policy_version'=NEW.subject_version::text)
            OR (NEW.reconciliation_run_id IS NOT NULL AND a.action='reconciliation.create' AND a.run_id=NEW.reconciliation_run_id
                AND EXISTS (SELECT 1 FROM reconciliation_runs rr
                    JOIN stock_snapshots s ON s.id=rr.stock_snapshot_id JOIN import_batches sb ON sb.id=s.batch_id
                    JOIN count_sessions c ON c.id=rr.count_session_id JOIN import_batches cb ON cb.id=c.batch_id
                    WHERE rr.id=a.run_id AND sb.warehouse_id=NEW.warehouse_id AND sb.mode=NEW.mode
                      AND cb.warehouse_id=sb.warehouse_id AND cb.mode=sb.mode))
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



CREATE OR REPLACE FUNCTION siris_workflow_recipients(event_key UUID, only_recipient UUID DEFAULT NULL)
RETURNS TABLE(recipient_id UUID,target_type TEXT,target_id UUID,message_code TEXT)
LANGUAGE sql STABLE AS $$
WITH context AS (
  SELECT o.*,a.action,a.actor_id,b.kind AS import_kind,b.created_by AS import_owner,
      c.issue,c.inbound_id,c.damage_report_id,c.assignee_id,c.owner_id,
      ca.review_lane,cr.requested_by,d.reported_by,n.assigned_to,n.assigned_by,kp.maker_id AS policy_maker
  FROM workflow_outbox o JOIN audit_events a ON a.id=o.audit_event_id AND a.warehouse_id=o.warehouse_id AND a.mode=o.mode
  LEFT JOIN import_batches b ON b.id=o.batch_id AND b.warehouse_id=o.warehouse_id AND b.mode=o.mode
  LEFT JOIN resolution_cases c ON c.id=o.case_id AND c.warehouse_id=o.warehouse_id AND c.mode=o.mode
  LEFT JOIN case_actions ca ON ca.case_id=c.id AND ca.case_version=o.subject_version
  LEFT JOIN correction_requests cr ON cr.id=o.correction_id AND cr.warehouse_id=o.warehouse_id AND cr.mode=o.mode
  LEFT JOIN damage_reports d ON d.id=c.damage_report_id AND d.warehouse_id=o.warehouse_id AND d.mode=o.mode
  LEFT JOIN management_recommendations n ON n.id=o.recommendation_id AND n.warehouse_id=o.warehouse_id AND n.mode=o.mode
  LEFT JOIN supplier_kpi_policies kp ON kp.id=o.kpi_policy_id AND kp.warehouse_id=o.warehouse_id AND kp.mode=o.mode
  WHERE o.id=event_key AND o.mode='UJI'
), batch_inbound AS (
  SELECT DISTINCT i.id AS inbound_id,expected.created_by AS buyer, t.case_id,
         EXISTS (SELECT 1 FROM receiving_events r WHERE r.inbound_id=i.id AND r.source_row_id=s.id AND r.is_closing) AS final
  FROM context t JOIN staging_rows s ON s.batch_id=t.batch_id
  JOIN inbound_references i ON i.warehouse_id=t.warehouse_id AND i.mode=t.mode
        AND i.source_ref=COALESCE(s.normalized_payload->>'inbound_source_ref',s.normalized_payload->>'source_ref')
  LEFT JOIN staging_rows e ON e.id=i.source_row_id
  LEFT JOIN import_batches expected ON expected.id=e.batch_id AND expected.warehouse_id=i.warehouse_id
    AND expected.mode=i.mode AND expected.kind='EXPECTED' AND expected.status='COMMITTED'
  WHERE t.import_kind IN ('EXPECTED','COMMITMENT','RECEIVING')
), case_buyer AS (
  SELECT b.created_by AS id FROM context t LEFT JOIN damage_reports d ON d.id=t.damage_report_id
  JOIN inbound_references i ON i.id=COALESCE(t.inbound_id,d.inbound_id) AND i.warehouse_id=t.warehouse_id AND i.mode=t.mode
  JOIN staging_rows s ON s.id=i.source_row_id JOIN import_batches b ON b.id=s.batch_id AND b.warehouse_id=i.warehouse_id
    AND b.mode=i.mode AND b.kind='EXPECTED' AND b.status='COMMITTED'
), linked_wo AS (
  SELECT p.work_order_material_id FROM context t
    JOIN work_order_material_provenance p ON p.warehouse_id=t.warehouse_id AND p.mode=t.mode
    JOIN batch_inbound bi ON bi.inbound_id=p.inbound_id
  WHERE t.import_kind IN ('EXPECTED','COMMITMENT') ORDER BY p.work_order_material_id LIMIT 1
), actor AS (
  SELECT u.id,u.role::text AS role,
         ARRAY(SELECT g.permission FROM account_permission_grants g
           WHERE g.user_id=u.id AND g.warehouse_id=t.warehouse_id AND g.mode=t.mode) AS grants
  FROM context t JOIN user_warehouses uw ON uw.warehouse_id=t.warehouse_id
  JOIN users u ON u.id=uw.user_id AND u.is_active
  JOIN warehouses w ON w.id=uw.warehouse_id AND w.is_active
  WHERE only_recipient IS NULL OR u.id=only_recipient
), permitted AS (
  SELECT a.id,
    CASE
      WHEN t.kpi_policy_id IS NOT NULL THEN 'KPI_POLICY'
      WHEN t.account_id IS NOT NULL THEN 'ADMIN_ACCOUNT'
      WHEN t.recommendation_id IS NOT NULL THEN 'RECOMMENDATION'
      WHEN t.correction_id IS NOT NULL THEN 'CORRECTION'
      WHEN t.reconciliation_run_id IS NOT NULL THEN 'RECONCILIATION_RUN'
      WHEN t.case_id IS NOT NULL AND t.damage_report_id IS NOT NULL AND a.role<>'MANAGEMENT' THEN 'DAMAGE_REPORT'
      WHEN t.case_id IS NOT NULL AND a.role='MANAGEMENT' AND t.damage_report_id IS NOT NULL THEN 'INBOUND_SUMMARY'
      WHEN t.issue='STOCK_DISCREPANCY' THEN 'DISCREPANCY_CASE'
      WHEN t.case_id IS NOT NULL THEN 'SUPPLIER_CASE'
      WHEN a.role='PRODUCTION' THEN 'WORK_ORDER_REFERENCE'
      WHEN a.role='MANAGEMENT' THEN 'INBOUND_SUMMARY'
      ELSE 'INBOUND_UPDATE'
    END AS target_type,
    CASE
      WHEN t.kpi_policy_id IS NOT NULL THEN t.kpi_policy_id
      WHEN t.account_id IS NOT NULL THEN t.account_id
      WHEN t.recommendation_id IS NOT NULL THEN t.recommendation_id
      WHEN t.correction_id IS NOT NULL THEN t.correction_id
      WHEN t.reconciliation_run_id IS NOT NULL THEN t.reconciliation_run_id
      WHEN t.damage_report_id IS NOT NULL AND a.role<>'MANAGEMENT' THEN t.damage_report_id
      WHEN a.role='MANAGEMENT' AND (t.damage_report_id IS NOT NULL OR t.batch_id IS NOT NULL) THEN t.warehouse_id
      WHEN t.case_id IS NOT NULL THEN t.case_id
      WHEN a.role='PRODUCTION' THEN (SELECT work_order_material_id FROM linked_wo)
      ELSE t.warehouse_id
    END AS target_id,
    UPPER(REPLACE(t.action,'.','_')) || CASE WHEN t.import_kind IS NULL THEN '' ELSE '_' || t.import_kind END AS code
  FROM context t CROSS JOIN actor a WHERE
    (t.account_id IS NOT NULL AND a.role='MANAGEMENT' AND 'account.manage'=ANY(a.grants))
    OR (t.kpi_policy_id IS NOT NULL AND a.role='MANAGEMENT' AND
       ((t.action='kpi.propose' AND a.id IS DISTINCT FROM t.policy_maker AND 'kpi.config.approve'=ANY(a.grants))
       OR (t.action='kpi.decide' AND a.id=t.policy_maker AND 'kpi.config.propose'=ANY(a.grants))))
    OR (t.correction_id IS NOT NULL AND ((a.role IN ('WAREHOUSE','PURCHASING') AND a.id=t.requested_by)
       OR (a.role='MANAGEMENT' AND 'revision.approve'=ANY(a.grants) AND a.id IS DISTINCT FROM t.requested_by)))
    OR (t.recommendation_id IS NOT NULL AND ((a.role='PURCHASING' AND a.id=t.assigned_to)
       OR (a.role='MANAGEMENT' AND (a.id=t.assigned_by OR 'recommendation.verify'=ANY(a.grants)))))
    OR (t.reconciliation_run_id IS NOT NULL AND ((a.role='WAREHOUSE' AND a.id=t.actor_id) OR a.role='MANAGEMENT'))
    OR (t.case_id IS NOT NULL AND t.issue='STOCK_DISCREPANCY' AND a.role='WAREHOUSE' AND a.id IN (t.owner_id,t.assignee_id))
    OR (t.case_id IS NOT NULL AND t.issue='DAMAGE' AND (
       (a.role='PURCHASING' AND (a.id=t.assignee_id OR a.id IN (SELECT id FROM case_buyer)))
       OR (a.role='WAREHOUSE' AND (a.id=t.reported_by OR (t.action='case.disposition.execute' AND 'damage.verify'=ANY(a.grants))))
       OR (a.role='MANAGEMENT' AND t.action='case.damage.verify')))
    OR (t.case_id IS NOT NULL AND t.issue IN ('DELIVERY_DELAY','QUANTITY_MISMATCH') AND (
       (a.role='PURCHASING' AND a.id IN (t.owner_id,t.assignee_id))
       OR (a.role='WAREHOUSE' AND t.review_lane='PHYSICAL' AND 'supplier.case.verify_physical'=ANY(a.grants))
       OR (a.role='MANAGEMENT' AND t.review_lane='EVALUATION' AND 'supplier.case.verify_evaluation'=ANY(a.grants))))
    OR (t.batch_id IS NOT NULL AND (
       (t.import_kind IN ('EXPECTED','COMMITMENT') AND a.role='WAREHOUSE' AND EXISTS (SELECT 1 FROM batch_inbound))
       OR (t.import_kind IN ('EXPECTED','COMMITMENT') AND a.role='PRODUCTION' AND EXISTS (SELECT 1 FROM linked_wo))
       OR (t.import_kind='RECEIVING' AND (a.role='WAREHOUSE' AND a.id=t.import_owner
           OR a.role='PURCHASING' AND EXISTS (SELECT 1 FROM batch_inbound bi WHERE bi.final AND bi.buyer=a.id)
           OR a.role='MANAGEMENT' AND EXISTS (SELECT 1 FROM batch_inbound bi WHERE bi.final)))))
)
SELECT id,target_type,target_id,code FROM permitted WHERE target_id IS NOT NULL;
$$;

DO $grants$
DECLARE grantee_name text;
BEGIN
  FOR grantee_name IN SELECT DISTINCT r.rolname FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
    JOIN pg_roles r ON r.oid=acl.grantee WHERE c.oid=to_regclass('import_batches')
    AND acl.privilege_type='INSERT' AND r.rolname<>current_user
  LOOP
    EXECUTE format('GRANT SELECT,INSERT ON supplier_kpi_policies,supplier_kpi_policy_categories,supplier_kpi_policy_components,
      supplier_kpi_policy_decisions,analytics_config_revisions,management_report_snapshots,supplier_scorecard_findings TO %I',grantee_name);
    EXECUTE format('GRANT UPDATE (version) ON supplier_kpi_policies TO %I',grantee_name);
  END LOOP;
END;
$grants$;
