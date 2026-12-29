-- Structural candidate for the v2.0 workflows. Requires canonical inbound/evidence and drafts 026–027.
ALTER TABLE inbound_references ADD CONSTRAINT uq_inbound_workflow_scope UNIQUE (id, warehouse_id, mode);

CREATE TABLE damage_reports (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode = 'UJI'),
    inbound_id UUID NOT NULL,
    receipt_id UUID NOT NULL,
    reported_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    damaged_quantity NUMERIC(20,6) NOT NULL CHECK (damaged_quantity > 0 AND damaged_quantity <> 'NaN'::numeric),
    uom VARCHAR(32) NOT NULL CHECK (btrim(uom) <> ''),
    condition TEXT NOT NULL CHECK (btrim(condition) <> ''),
    quarantine_reference TEXT CHECK (btrim(quarantine_reference) <> ''),
    state TEXT NOT NULL DEFAULT 'REPORTED' CHECK (state IN ('REPORTED','QUARANTINED','AWAITING_DISPOSITION','AWAITING_EXECUTION','VERIFIED','RETURNED')),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    occurred_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, warehouse_id, mode),
    FOREIGN KEY (inbound_id, warehouse_id, mode) REFERENCES inbound_references(id, warehouse_id, mode),
    FOREIGN KEY (inbound_id, receipt_id) REFERENCES receiving_events(inbound_id, id)
);
CREATE INDEX idx_damage_report_scope_queue ON damage_reports(warehouse_id, mode, state, updated_at DESC, id DESC);
CREATE INDEX idx_damage_report_receipt ON damage_reports(receipt_id);
ALTER TABLE resolution_cases ADD FOREIGN KEY (damage_report_id, warehouse_id, mode)
    REFERENCES damage_reports(id, warehouse_id, mode);

CREATE TABLE supplier_case_contacts (
    case_id UUID NOT NULL,
    case_version INTEGER NOT NULL,
    channel TEXT NOT NULL CHECK (btrim(channel) <> ''),
    supplier_reference TEXT CHECK (btrim(supplier_reference) <> ''),
    summary TEXT NOT NULL CHECK (btrim(summary) <> ''),
    occurred_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (case_id, case_version),
    FOREIGN KEY (case_id, case_version) REFERENCES case_actions(case_id, case_version)
);

CREATE TABLE disposition_versions (
    damage_report_id UUID NOT NULL REFERENCES damage_reports(id) ON DELETE RESTRICT,
    version INTEGER NOT NULL CHECK (version > 0),
    previous_version INTEGER,
    option TEXT NOT NULL CHECK (option IN ('RETURN','SEPARATE_STORAGE','REPLACEMENT','ADDITION')),
    decided_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    supplier_confirmation_ref TEXT NOT NULL CHECK (btrim(supplier_confirmation_ref) <> ''),
    reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
    quantity NUMERIC(20,6) NOT NULL CHECK (quantity > 0 AND quantity <> 'NaN'::numeric),
    uom VARCHAR(32) NOT NULL CHECK (btrim(uom) <> ''),
    effective_at TIMESTAMPTZ NOT NULL,
    due_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (damage_report_id, version),
    FOREIGN KEY (damage_report_id, previous_version) REFERENCES disposition_versions(damage_report_id, version),
    CHECK (CASE WHEN version=1 THEN previous_version IS NULL ELSE previous_version IS NOT NULL AND previous_version=version-1 END)
);

CREATE TABLE supplier_return_tracks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode = 'UJI'),
    damage_report_id UUID NOT NULL,
    disposition_version INTEGER NOT NULL,
    erp_reference TEXT NOT NULL CHECK (btrim(erp_reference) <> ''),
    quantity NUMERIC(20,6) NOT NULL CHECK (quantity > 0 AND quantity <> 'NaN'::numeric),
    uom VARCHAR(32) NOT NULL CHECK (btrim(uom) <> ''),
    state TEXT NOT NULL DEFAULT 'APPROVED' CHECK (state IN ('APPROVED','SENT','CONFIRMED','AWAITING_VERIFICATION','VERIFIED','CLOSED')),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, warehouse_id, mode),
    UNIQUE (id, damage_report_id, disposition_version),
    UNIQUE (damage_report_id, disposition_version, erp_reference),
    FOREIGN KEY (damage_report_id, warehouse_id, mode) REFERENCES damage_reports(id, warehouse_id, mode),
    FOREIGN KEY (damage_report_id, disposition_version) REFERENCES disposition_versions(damage_report_id, version)
);
CREATE INDEX idx_supplier_return_scope_queue ON supplier_return_tracks(warehouse_id, mode, state, updated_at DESC, id DESC);

CREATE TABLE supplier_return_actions (
    return_id UUID NOT NULL REFERENCES supplier_return_tracks(id) ON DELETE RESTRICT,
    return_version INTEGER NOT NULL CHECK (return_version > 0),
    state TEXT NOT NULL CHECK (state IN ('APPROVED','SENT','CONFIRMED','AWAITING_VERIFICATION','VERIFIED','CLOSED')),
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
    occurred_at TIMESTAMPTZ NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (return_id, return_version)
);

CREATE TABLE damage_verifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode = 'UJI'),
    damage_report_id UUID NOT NULL,
    disposition_version INTEGER NOT NULL,
    execution_reference TEXT NOT NULL CHECK (btrim(execution_reference) <> ''),
    return_id UUID,
    verifier_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    outcome TEXT NOT NULL CHECK (outcome IN ('VERIFIED','RETURNED')),
    quantity NUMERIC(20,6) NOT NULL CHECK (quantity >= 0 AND quantity <> 'NaN'::numeric),
    uom VARCHAR(32) NOT NULL CHECK (btrim(uom) <> ''),
    reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
    executed_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (verified_at >= executed_at),
    UNIQUE (id, warehouse_id, mode),
    FOREIGN KEY (damage_report_id, warehouse_id, mode) REFERENCES damage_reports(id, warehouse_id, mode),
    FOREIGN KEY (damage_report_id, disposition_version) REFERENCES disposition_versions(damage_report_id, version),
    FOREIGN KEY (return_id, damage_report_id, disposition_version) REFERENCES supplier_return_tracks(id, damage_report_id, disposition_version)
);
CREATE UNIQUE INDEX uq_verified_damage_execution
    ON damage_verifications(damage_report_id, disposition_version, execution_reference) WHERE outcome='VERIFIED';
CREATE UNIQUE INDEX uq_verified_damage_return ON damage_verifications(return_id)
    WHERE return_id IS NOT NULL AND outcome='VERIFIED';

CREATE TABLE management_recommendations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    mode VARCHAR(16) NOT NULL CHECK (mode = 'UJI'),
    source_case_id UUID,
    source_metric_ref TEXT CHECK (btrim(source_metric_ref) <> ''),
    assigned_to UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    assigned_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    instruction TEXT NOT NULL CHECK (btrim(instruction) <> ''),
    state TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN','IN_PROGRESS','AWAITING_REVIEW','RESOLVED','RETURNED')),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    due_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, warehouse_id, mode),
    CHECK (num_nonnulls(source_case_id, source_metric_ref)=1 AND assigned_by<>assigned_to),
    FOREIGN KEY (source_case_id, warehouse_id, mode) REFERENCES resolution_cases(id, warehouse_id, mode)
);
CREATE INDEX idx_recommendation_scope_queue ON management_recommendations(warehouse_id, mode, assigned_to, state, due_at, id);

CREATE TABLE recommendation_actions (
    recommendation_id UUID NOT NULL REFERENCES management_recommendations(id) ON DELETE RESTRICT,
    version INTEGER NOT NULL CHECK (version > 0),
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    action TEXT NOT NULL CHECK (action IN ('ASSIGN','SUBMIT_RESOLUTION','VERIFY','RETURN')),
    reviewed_version INTEGER,
    reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
    occurred_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (recommendation_id, version),
    CHECK ((action IN ('VERIFY','RETURN')) = (reviewed_version IS NOT NULL)),
    CHECK (reviewed_version < version),
    FOREIGN KEY (recommendation_id, reviewed_version) REFERENCES recommendation_actions(recommendation_id, version)
);

CREATE TABLE supplier_kpi_policies (
    warehouse_id UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    mode VARCHAR(16) NOT NULL CHECK (mode = 'UJI'),
    version INTEGER NOT NULL CHECK (version > 0),
    maker_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    effective_from TIMESTAMPTZ NOT NULL,
    effective_until TIMESTAMPTZ,
    proposed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (warehouse_id, mode, version),
    UNIQUE (warehouse_id, mode, version, maker_id),
    CHECK (effective_until > effective_from)
);

CREATE TABLE supplier_kpi_policy_components (
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL,
    policy_version INTEGER NOT NULL,
    metric_code VARCHAR(32) NOT NULL,
    config_revision INTEGER NOT NULL,
    PRIMARY KEY (warehouse_id, mode, policy_version, metric_code),
    FOREIGN KEY (warehouse_id, mode, policy_version) REFERENCES supplier_kpi_policies(warehouse_id, mode, version),
    FOREIGN KEY (warehouse_id, mode, metric_code, config_revision)
        REFERENCES analytics_config_revisions(warehouse_id, mode, metric_code, revision)
);

CREATE TABLE supplier_kpi_policy_decisions (
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL,
    policy_version INTEGER NOT NULL,
    maker_id UUID NOT NULL,
    checker_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    decision TEXT NOT NULL CHECK (decision IN ('APPROVED','REJECTED')),
    reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
    decided_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (warehouse_id, mode, policy_version),
    CHECK (maker_id <> checker_id),
    FOREIGN KEY (warehouse_id, mode, policy_version, maker_id) REFERENCES supplier_kpi_policies(warehouse_id, mode, version, maker_id)
);

CREATE TABLE supplier_kpi_policy_categories (
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL,
    policy_version INTEGER NOT NULL,
    category_code TEXT NOT NULL CHECK (btrim(category_code) <> ''),
    minimum_score NUMERIC(8,6) NOT NULL CHECK (minimum_score BETWEEN 0 AND 1),
    maximum_score NUMERIC(8,6) NOT NULL CHECK (maximum_score BETWEEN 0 AND 1),
    CHECK (minimum_score < maximum_score),
    PRIMARY KEY (warehouse_id, mode, policy_version, category_code),
    FOREIGN KEY (warehouse_id, mode, policy_version) REFERENCES supplier_kpi_policies(warehouse_id, mode, version)
);

CREATE FUNCTION siris_lock_policy_components() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM supplier_kpi_policies WHERE warehouse_id=NEW.warehouse_id AND mode=NEW.mode
        AND version=NEW.policy_version FOR UPDATE;
    IF TG_TABLE_NAME <> 'supplier_kpi_policy_decisions' AND EXISTS (
        SELECT 1 FROM supplier_kpi_policy_decisions d WHERE d.warehouse_id=NEW.warehouse_id
            AND d.mode=NEW.mode AND d.policy_version=NEW.policy_version
    ) THEN
        RAISE EXCEPTION 'Decided KPI policy components are immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_policy_component_insert BEFORE INSERT ON supplier_kpi_policy_components
    FOR EACH ROW EXECUTE FUNCTION siris_lock_policy_components();
CREATE TRIGGER trg_policy_category_insert BEFORE INSERT ON supplier_kpi_policy_categories
    FOR EACH ROW EXECUTE FUNCTION siris_lock_policy_components();
CREATE TRIGGER trg_policy_decision_insert BEFORE INSERT ON supplier_kpi_policy_decisions
    FOR EACH ROW EXECUTE FUNCTION siris_lock_policy_components();

-- Link private, existing evidence. Phase 04 adapts the upload target model for new sources.
CREATE TABLE workflow_evidence_links (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    mode VARCHAR(16) NOT NULL CHECK (mode = 'UJI'),
    evidence_id UUID NOT NULL REFERENCES evidence(id) ON DELETE RESTRICT,
    case_id UUID,
    correction_id UUID,
    correction_revision INTEGER,
    damage_report_id UUID,
    verification_id UUID,
    return_id UUID,
    recommendation_id UUID,
    linked_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((correction_id IS NULL) = (correction_revision IS NULL)),
    CHECK (num_nonnulls(case_id, correction_id, damage_report_id, verification_id, return_id, recommendation_id)=1),
    UNIQUE NULLS NOT DISTINCT (evidence_id, case_id, correction_id, correction_revision, damage_report_id, verification_id, return_id, recommendation_id),
    FOREIGN KEY (case_id, warehouse_id, mode) REFERENCES resolution_cases(id, warehouse_id, mode),
    FOREIGN KEY (correction_id, warehouse_id, mode) REFERENCES correction_requests(id, warehouse_id, mode),
    FOREIGN KEY (correction_id, correction_revision) REFERENCES correction_revisions(request_id, revision),
    FOREIGN KEY (damage_report_id, warehouse_id, mode) REFERENCES damage_reports(id, warehouse_id, mode),
    FOREIGN KEY (verification_id, warehouse_id, mode) REFERENCES damage_verifications(id, warehouse_id, mode),
    FOREIGN KEY (return_id, warehouse_id, mode) REFERENCES supplier_return_tracks(id, warehouse_id, mode),
    FOREIGN KEY (recommendation_id, warehouse_id, mode) REFERENCES management_recommendations(id, warehouse_id, mode)
);

CREATE FUNCTION siris_check_workflow_evidence() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM evidence e JOIN stock_lines l ON l.id=e.stock_line_id
        JOIN stock_snapshots s ON s.id=l.snapshot_id JOIN import_batches b ON b.id=s.batch_id
        WHERE e.id=NEW.evidence_id AND e.storage_state='READY' AND b.warehouse_id=NEW.warehouse_id AND b.mode=NEW.mode
    ) THEN
        RAISE EXCEPTION 'Workflow evidence is unavailable or out of scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_workflow_evidence_scope BEFORE INSERT ON workflow_evidence_links
    FOR EACH ROW EXECUTE FUNCTION siris_check_workflow_evidence();

DO $history$
DECLARE
    history_table TEXT;
BEGIN
    FOREACH history_table IN ARRAY ARRAY['supplier_case_contacts','disposition_versions','supplier_return_actions',
        'damage_verifications','recommendation_actions','supplier_kpi_policies','supplier_kpi_policy_components',
        'supplier_kpi_policy_decisions','supplier_kpi_policy_categories','workflow_evidence_links'] LOOP
        EXECUTE format('CREATE TRIGGER trg_workflow_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW '
            'EXECUTE FUNCTION siris_reject_workflow_history_mutation()', history_table);
        EXECUTE format('CREATE TRIGGER trg_workflow_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT '
            'EXECUTE FUNCTION siris_reject_workflow_history_mutation()', history_table);
    END LOOP;
END;
$history$;
