-- Phase 01 draft. Requires canonical 001–023 including immutable UJI source facts.
ALTER TABLE import_batches ADD CONSTRAINT uq_import_batch_scope_id UNIQUE (id, warehouse_id, mode);
ALTER TABLE staging_rows ADD CONSTRAINT uq_staging_row_batch_id UNIQUE (id, batch_id);

CREATE TABLE correction_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode IN ('ACTUAL','UJI')),
    source_batch_id UUID NOT NULL,
    source_row_id UUID,
    requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    workflow_kind TEXT NOT NULL CHECK (workflow_kind IN ('DRAFT','COMMITTED')),
    state TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (state IN ('REQUESTED','APPROVED','REJECTED','APPLIED','CANCELLED')),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    reviewed_revision INTEGER,
    reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    reviewed_at TIMESTAMPTZ,
    review_reason TEXT CHECK (btrim(review_reason) <> ''),
    applied_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    replacement_batch_id UUID,
    applied_at TIMESTAMPTZ,
    effective_at TIMESTAMPTZ,
    cancelled_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    cancelled_at TIMESTAMPTZ,
    cancellation_reason TEXT CHECK (btrim(cancellation_reason) <> ''),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, warehouse_id, mode),
    FOREIGN KEY (source_batch_id, warehouse_id, mode) REFERENCES import_batches(id, warehouse_id, mode),
    FOREIGN KEY (source_row_id, source_batch_id) REFERENCES staging_rows(id, batch_id),
    FOREIGN KEY (replacement_batch_id, warehouse_id, mode) REFERENCES import_batches(id, warehouse_id, mode),
    CHECK (replacement_batch_id <> source_batch_id),
    CHECK (workflow_kind <> 'DRAFT' OR state NOT IN ('APPROVED','REJECTED')),
    CHECK ((state IN ('APPROVED','REJECTED') OR (state = 'APPLIED' AND workflow_kind = 'COMMITTED')) =
        (num_nonnulls(reviewed_revision, reviewed_by, reviewed_at, review_reason) = 4)),
    CHECK (num_nonnulls(reviewed_revision, reviewed_by, reviewed_at, review_reason) IN (0,4)),
    CHECK (reviewed_by IS NULL OR reviewed_by <> requested_by),
    CHECK ((state = 'APPLIED' AND num_nonnulls(applied_by, replacement_batch_id, applied_at, effective_at) = 4)
        OR (state <> 'APPLIED' AND num_nonnulls(applied_by, replacement_batch_id, applied_at, effective_at) = 0)),
    CHECK ((state = 'CANCELLED' AND num_nonnulls(cancelled_by, cancelled_at, cancellation_reason) = 3)
        OR (state <> 'CANCELLED' AND num_nonnulls(cancelled_by, cancelled_at, cancellation_reason) = 0))
);
CREATE INDEX idx_correction_scope_cursor ON correction_requests (warehouse_id, mode, updated_at DESC, id DESC);
CREATE UNIQUE INDEX uq_correction_open_source ON correction_requests (source_batch_id, source_row_id) NULLS NOT DISTINCT
    WHERE state IN ('REQUESTED','APPROVED');
CREATE UNIQUE INDEX uq_correction_active_successor ON correction_requests (source_batch_id, source_row_id) NULLS NOT DISTINCT WHERE state = 'APPLIED';

CREATE FUNCTION siris_preserve_correction_source() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(NEW.id, NEW.warehouse_id, NEW.mode, NEW.source_batch_id, NEW.source_row_id, NEW.requested_by, NEW.workflow_kind, NEW.created_at)
        IS DISTINCT FROM ROW(OLD.id, OLD.warehouse_id, OLD.mode, OLD.source_batch_id, OLD.source_row_id,
                             OLD.requested_by, OLD.workflow_kind, OLD.created_at) THEN
        RAISE EXCEPTION 'Correction source is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.version <> OLD.version + 1 OR NOT ((OLD.state = 'REQUESTED' AND NEW.state IN ('CANCELLED','REJECTED','APPROVED'))
        OR (OLD.state = 'REQUESTED' AND OLD.workflow_kind = 'DRAFT' AND NEW.state = 'APPLIED')
        OR (OLD.state = 'APPROVED' AND NEW.state = 'APPLIED')) THEN
        RAISE EXCEPTION 'Invalid correction transition' USING ERRCODE = '23514';
    END IF;
    IF OLD.state = 'APPROVED' AND ROW(NEW.reviewed_revision, NEW.reviewed_by, NEW.reviewed_at, NEW.review_reason)
        IS DISTINCT FROM ROW(OLD.reviewed_revision, OLD.reviewed_by, OLD.reviewed_at, OLD.review_reason) THEN
        RAISE EXCEPTION 'Correction review is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_correction_source_immutable BEFORE UPDATE ON correction_requests
    FOR EACH ROW EXECUTE FUNCTION siris_preserve_correction_source();

CREATE TABLE correction_replacement_batches (
    batch_id UUID PRIMARY KEY,
    request_id UUID NOT NULL,
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL,
    UNIQUE (request_id, batch_id),
    FOREIGN KEY (request_id, warehouse_id, mode) REFERENCES correction_requests (id, warehouse_id, mode),
    FOREIGN KEY (batch_id, warehouse_id, mode) REFERENCES import_batches (id, warehouse_id, mode)
);
ALTER TABLE correction_requests ADD FOREIGN KEY (id, replacement_batch_id)
    REFERENCES correction_replacement_batches (request_id, batch_id);

CREATE TABLE correction_revisions (
    request_id UUID NOT NULL REFERENCES correction_requests(id) ON DELETE RESTRICT,
    revision INTEGER NOT NULL CHECK (revision > 0),
    previous_revision INTEGER,
    replacement_batch_id UUID NOT NULL,
    replacement_row_id UUID,
    preview_fingerprint CHAR(64) NOT NULL,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
    before_values JSONB NOT NULL CHECK (jsonb_typeof(before_values) = 'object'),
    after_values JSONB NOT NULL CHECK (jsonb_typeof(after_values) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (request_id, revision),
    FOREIGN KEY (request_id, replacement_batch_id) REFERENCES correction_replacement_batches (request_id, batch_id),
    FOREIGN KEY (replacement_row_id, replacement_batch_id) REFERENCES staging_rows (id, batch_id),
    FOREIGN KEY (replacement_batch_id, preview_fingerprint) REFERENCES import_preview_revisions (batch_id, fingerprint),
    FOREIGN KEY (request_id, previous_revision) REFERENCES correction_revisions(request_id, revision),
    CHECK ((revision = 1 AND previous_revision IS NULL)
        OR (revision > 1 AND previous_revision IS NOT NULL AND previous_revision = revision - 1))
);
ALTER TABLE correction_requests ADD FOREIGN KEY (id, reviewed_revision)
    REFERENCES correction_revisions(request_id, revision);

CREATE TABLE resolution_cases (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    mode VARCHAR(16) NOT NULL CHECK (mode IN ('ACTUAL','UJI')),
    inbound_id UUID REFERENCES inbound_references(id) ON DELETE RESTRICT,
    reconciliation_line_id UUID REFERENCES reconciliation_lines(id) ON DELETE RESTRICT,
    validation_issue_id UUID REFERENCES validation_issues(id) ON DELETE RESTRICT,
    damage_report_id UUID,
    issue TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN (
        'OPEN','INVESTIGATING','WAITING_RESPONSE','IN_RESOLUTION','READY_FOR_REVIEW','RESOLVED','CANCELLED'
    )),
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    assignee_id UUID REFERENCES users(id) ON DELETE RESTRICT,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    occurred_at TIMESTAMPTZ NOT NULL,
    due_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, warehouse_id, mode),
    UNIQUE NULLS NOT DISTINCT (warehouse_id, mode, issue, inbound_id, reconciliation_line_id, validation_issue_id, damage_report_id),
    CHECK (num_nonnulls(inbound_id, reconciliation_line_id, validation_issue_id, damage_report_id) = 1),
    CHECK ((inbound_id IS NOT NULL AND issue IN ('DELIVERY_DELAY','QUANTITY_MISMATCH'))
        OR (reconciliation_line_id IS NOT NULL AND issue = 'STOCK_DISCREPANCY')
        OR (validation_issue_id IS NOT NULL AND issue = 'DATA_ISSUE')
        OR (damage_report_id IS NOT NULL AND issue = 'DAMAGE'))
);
CREATE INDEX idx_case_scope_cursor ON resolution_cases (warehouse_id, mode, updated_at DESC, id DESC);
CREATE INDEX idx_case_assignee_queue ON resolution_cases (assignee_id, warehouse_id, mode, due_at, id)
    WHERE state NOT IN ('RESOLVED','CANCELLED');

-- Check referential scope using existing provenance. Eligibility stays in the domain rules.
CREATE FUNCTION siris_check_case_source_scope() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF ROW(NEW.warehouse_id, NEW.mode, NEW.issue, NEW.inbound_id, NEW.reconciliation_line_id,
               NEW.validation_issue_id, NEW.damage_report_id, NEW.occurred_at)
            IS DISTINCT FROM ROW(OLD.warehouse_id, OLD.mode, OLD.issue, OLD.inbound_id, OLD.reconciliation_line_id,
                                 OLD.validation_issue_id, OLD.damage_report_id, OLD.occurred_at) THEN
            RAISE EXCEPTION 'Case source is immutable' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    -- Damage provenance is enforced by the scoped FK in the workflow draft 030.
    IF NEW.damage_report_id IS NOT NULL THEN
        RETURN NEW;
    END IF;
    IF NOT (EXISTS (
        SELECT 1 FROM inbound_references i WHERE i.id = NEW.inbound_id
          AND i.warehouse_id = NEW.warehouse_id AND i.mode = NEW.mode
    ) OR EXISTS (
        SELECT 1 FROM reconciliation_lines l JOIN reconciliation_runs r ON r.id = l.run_id
        JOIN stock_snapshots s ON s.id = r.stock_snapshot_id JOIN import_batches sb ON sb.id = s.batch_id
        JOIN count_sessions c ON c.id = r.count_session_id JOIN import_batches cb ON cb.id = c.batch_id
        WHERE l.id = NEW.reconciliation_line_id AND sb.warehouse_id = NEW.warehouse_id AND sb.mode = NEW.mode
          AND cb.warehouse_id = sb.warehouse_id AND cb.mode = sb.mode
    ) OR EXISTS (
        SELECT 1 FROM validation_issues i JOIN import_batches b ON b.id = i.batch_id
        WHERE i.id = NEW.validation_issue_id AND b.warehouse_id = NEW.warehouse_id AND b.mode = NEW.mode
    )) THEN
        RAISE EXCEPTION 'Case source scope mismatch' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_case_source_scope BEFORE INSERT OR UPDATE ON resolution_cases
    FOR EACH ROW EXECUTE FUNCTION siris_check_case_source_scope();

CREATE TABLE case_actions (
    case_id UUID NOT NULL REFERENCES resolution_cases(id) ON DELETE RESTRICT,
    case_version INTEGER NOT NULL CHECK (case_version > 0),
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    action TEXT NOT NULL CHECK (action IN (
        'ASSIGN','REQUEST_RESPONSE','RESUME','START_RESOLUTION','SUBMIT_REVIEW',
        'RETURN_TO_INVESTIGATION','RESOLVE','REOPEN','CANCEL','RECORD_SUPPLIER_FOLLOW_UP'
    )),
    reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
    occurred_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (case_id, case_version)
);

CREATE FUNCTION siris_reject_workflow_history_mutation() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Workflow history is append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER trg_correction_revisions_immutable BEFORE UPDATE OR DELETE ON correction_revisions
    FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();
CREATE TRIGGER trg_correction_revisions_no_truncate BEFORE TRUNCATE ON correction_revisions
    FOR EACH STATEMENT EXECUTE FUNCTION siris_reject_workflow_history_mutation();
CREATE TRIGGER trg_correction_reservations_immutable BEFORE UPDATE OR DELETE ON correction_replacement_batches
    FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();
CREATE TRIGGER trg_correction_reservations_no_truncate BEFORE TRUNCATE ON correction_replacement_batches
    FOR EACH STATEMENT EXECUTE FUNCTION siris_reject_workflow_history_mutation();
CREATE TRIGGER trg_case_actions_immutable BEFORE UPDATE OR DELETE ON case_actions
    FOR EACH ROW EXECUTE FUNCTION siris_reject_workflow_history_mutation();
CREATE TRIGGER trg_case_actions_no_truncate BEFORE TRUNCATE ON case_actions
    FOR EACH STATEMENT EXECUTE FUNCTION siris_reject_workflow_history_mutation();
