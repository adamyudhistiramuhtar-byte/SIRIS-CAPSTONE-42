-- Phase 01 draft. Requires canonical audit 023 and drafts 025–026.
ALTER TABLE audit_events ADD CONSTRAINT uq_audit_event_workflow_scope UNIQUE (id, warehouse_id, mode);

CREATE TABLE workflow_outbox (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    mode VARCHAR(16) NOT NULL CHECK (mode IN ('ACTUAL','UJI')),
    audit_event_id UUID NOT NULL UNIQUE,
    batch_id UUID,
    case_id UUID,
    correction_id UUID,
    account_id UUID REFERENCES users(id) ON DELETE RESTRICT,
    subject_version INTEGER NOT NULL CHECK (subject_version > 0),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    available_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMPTZ,
    dead_lettered_at TIMESTAMPTZ,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    lease_token UUID,
    lease_until TIMESTAMPTZ,
    last_error_code VARCHAR(64),
    UNIQUE (id, warehouse_id, mode),
    UNIQUE NULLS NOT DISTINCT (warehouse_id, mode, batch_id, case_id, correction_id, account_id, subject_version),
    FOREIGN KEY (audit_event_id, warehouse_id, mode) REFERENCES audit_events(id, warehouse_id, mode),
    FOREIGN KEY (batch_id, warehouse_id, mode) REFERENCES import_batches(id, warehouse_id, mode),
    FOREIGN KEY (case_id, warehouse_id, mode) REFERENCES resolution_cases(id, warehouse_id, mode),
    FOREIGN KEY (correction_id, warehouse_id, mode) REFERENCES correction_requests(id, warehouse_id, mode),
    CHECK (num_nonnulls(batch_id, case_id, correction_id, account_id) = 1),
    CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
    CHECK (num_nonnulls(completed_at, dead_lettered_at) <= 1),
    CHECK ((completed_at IS NULL AND dead_lettered_at IS NULL) OR lease_token IS NULL)
);
CREATE INDEX idx_workflow_outbox_retry ON workflow_outbox (available_at, id)
    INCLUDE (lease_until) WHERE completed_at IS NULL AND dead_lettered_at IS NULL;

CREATE FUNCTION siris_check_workflow_outbox_event() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF ROW(NEW.id, NEW.warehouse_id, NEW.mode, NEW.audit_event_id, NEW.batch_id, NEW.case_id,
               NEW.correction_id, NEW.account_id, NEW.subject_version, NEW.occurred_at, NEW.created_at)
            IS DISTINCT FROM ROW(OLD.id, OLD.warehouse_id, OLD.mode, OLD.audit_event_id, OLD.batch_id, OLD.case_id,
                                 OLD.correction_id, OLD.account_id, OLD.subject_version, OLD.occurred_at, OLD.created_at) THEN
            RAISE EXCEPTION 'Workflow event identity is immutable' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM audit_events a
        WHERE a.id = NEW.audit_event_id AND a.warehouse_id = NEW.warehouse_id AND a.mode = NEW.mode
          AND a.outcome = 'SUCCESS'
          AND ((NEW.batch_id IS NOT NULL AND a.action = 'import.commit' AND a.batch_id = NEW.batch_id)
            OR (NEW.case_id IS NOT NULL AND a.action IN ('case.create', 'case.action'))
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
CREATE TRIGGER trg_workflow_outbox_event BEFORE INSERT OR UPDATE ON workflow_outbox
    FOR EACH ROW EXECUTE FUNCTION siris_check_workflow_outbox_event();

CREATE TABLE notification_inbox (
    event_id UUID NOT NULL,
    recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at TIMESTAMPTZ,
    PRIMARY KEY (event_id, recipient_id),
    FOREIGN KEY (event_id, warehouse_id, mode) REFERENCES workflow_outbox(id, warehouse_id, mode)
);
CREATE INDEX idx_notification_scope_cursor ON notification_inbox
    (recipient_id, warehouse_id, mode, created_at DESC, event_id DESC);
CREATE INDEX idx_notification_unread ON notification_inbox
    (recipient_id, warehouse_id, mode) WHERE read_at IS NULL;

-- Draft/approval activation is intentionally absent. Each revision represents one metric definition.
CREATE TABLE analytics_config_revisions (
    warehouse_id UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    mode VARCHAR(16) NOT NULL CHECK (mode IN ('ACTUAL','UJI')),
    metric_code VARCHAR(32) NOT NULL CHECK (btrim(metric_code) <> ''),
    revision INTEGER NOT NULL CHECK (revision > 0),
    rule_version VARCHAR(64) NOT NULL CHECK (btrim(rule_version) <> ''),
    weight NUMERIC(20,6) CHECK (weight BETWEEN 0 AND 1),
    target NUMERIC(20,6) CHECK (target <> 'NaN'::numeric),
    target_uom VARCHAR(32) CHECK (btrim(target_uom) <> ''),
    effective_at TIMESTAMPTZ NOT NULL,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (warehouse_id, mode, metric_code, revision),
    CHECK ((target IS NULL) = (target_uom IS NULL))
);
CREATE INDEX idx_analytics_config_as_of ON analytics_config_revisions
    (warehouse_id, mode, metric_code, effective_at DESC, revision DESC);
CREATE TRIGGER trg_analytics_config_immutable BEFORE UPDATE OR DELETE ON analytics_config_revisions
    FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();
CREATE TRIGGER trg_analytics_config_no_truncate BEFORE TRUNCATE ON analytics_config_revisions
    FOR EACH STATEMENT EXECUTE FUNCTION siris_reject_workflow_history_mutation();
