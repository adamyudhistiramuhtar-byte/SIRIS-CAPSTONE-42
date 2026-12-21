-- Additive rollout. Existing finalized batches and completed replay rows stay valid.
CREATE TABLE IF NOT EXISTS import_preview_revisions (
    id UUID PRIMARY KEY,
    batch_id UUID NOT NULL REFERENCES import_batches(id) ON DELETE RESTRICT,
    fingerprint CHAR(64) NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    validation_fingerprint CHAR(64) NOT NULL CHECK (validation_fingerprint ~ '^[0-9a-f]{64}$'),
    reference_snapshot_hash CHAR(64) NOT NULL CHECK (reference_snapshot_hash ~ '^[0-9a-f]{64}$'),
    warning_set_hash CHAR(64) NOT NULL CHECK (warning_set_hash ~ '^[0-9a-f]{64}$'),
    result JSONB NOT NULL CHECK (jsonb_typeof(result) = 'object'),
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL,
    UNIQUE (batch_id, fingerprint)
);

CREATE TABLE IF NOT EXISTS import_warning_acknowledgments (
    preview_id UUID PRIMARY KEY REFERENCES import_preview_revisions(id) ON DELETE RESTRICT,
    actor_id UUID NOT NULL REFERENCES users(id),
    warning_set_hash CHAR(64) NOT NULL CHECK (warning_set_hash ~ '^[0-9a-f]{64}$'),
    issue_ids JSONB NOT NULL CHECK (jsonb_typeof(issue_ids) = 'array'),
    acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- A legacy pending preview can be regenerated. No historical content is inferred.
CREATE OR REPLACE FUNCTION prevent_import_revision_changes() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Import preview and acknowledgment records are append-only' USING ERRCODE = '55000';
END;
$$;

DO $guards$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'import_preview_revisions'::regclass AND tgname = 'trg_import_preview_immutable') THEN
        CREATE TRIGGER trg_import_preview_immutable BEFORE UPDATE OR DELETE ON import_preview_revisions
            FOR EACH ROW EXECUTE FUNCTION prevent_import_revision_changes();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'import_warning_acknowledgments'::regclass AND tgname = 'trg_import_warning_ack_immutable') THEN
        CREATE TRIGGER trg_import_warning_ack_immutable BEFORE UPDATE OR DELETE ON import_warning_acknowledgments
            FOR EACH ROW EXECUTE FUNCTION prevent_import_revision_changes();
    END IF;
END;
$guards$;

CREATE OR REPLACE FUNCTION prevent_staged_source_changes() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
       OR NEW.row_number IS DISTINCT FROM OLD.row_number OR NEW.component IS DISTINCT FROM OLD.component
       OR NEW.raw_payload IS DISTINCT FROM OLD.raw_payload OR NEW.normalized_payload IS DISTINCT FROM OLD.normalized_payload THEN
        RAISE EXCEPTION 'Staged source row is immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'staging_rows'::regclass AND tgname = 'trg_staging_source_immutable') THEN
        CREATE TRIGGER trg_staging_source_immutable BEFORE UPDATE ON staging_rows
            FOR EACH ROW EXECUTE FUNCTION prevent_staged_source_changes();
    END IF;
END;
$guard$;

-- New inventory commits have an independent content key. Legacy rows stay NULL
-- pending an inventory-source preflight and an approved historical backfill.
ALTER TABLE import_batches ADD COLUMN IF NOT EXISTS inventory_content_hash CHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uq_committed_inventory_content
    ON import_batches(warehouse_id, mode, kind, cutoff_id, inventory_content_hash)
    WHERE status='COMMITTED' AND kind IN ('STOCK','COUNT') AND inventory_content_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION prevent_import_source_changes() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.mode = 'UJI' AND OLD.status = 'COMMITTED'
       AND (NEW.status IS DISTINCT FROM OLD.status
            OR NEW.inventory_content_hash IS DISTINCT FROM OLD.inventory_content_hash) THEN
        RAISE EXCEPTION 'Committed import identity is immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.mode = 'UJI' AND OLD.source_hash IS NOT NULL AND (
        ROW(NEW.id, NEW.warehouse_id, NEW.mode, NEW.kind, NEW.cutoff_id, NEW.created_by, NEW.row_count,
            NEW.source_hash, NEW.source_reference, NEW.source_timezone, NEW.contract_version,
            NEW.source_adapter_version, NEW.metadata, NEW.source_metadata)
        IS DISTINCT FROM
        ROW(OLD.id, OLD.warehouse_id, OLD.mode, OLD.kind, OLD.cutoff_id, OLD.created_by, OLD.row_count,
            OLD.source_hash, OLD.source_reference, OLD.source_timezone, OLD.contract_version,
            OLD.source_adapter_version, OLD.metadata, OLD.source_metadata)
    ) THEN
        RAISE EXCEPTION 'Import source identity is immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'import_batches'::regclass AND tgname = 'trg_import_source_immutable') THEN
        CREATE TRIGGER trg_import_source_immutable BEFORE UPDATE ON import_batches
            FOR EACH ROW EXECUTE FUNCTION prevent_import_source_changes();
    END IF;
END;
$guard$;

-- Runtime roles with existing import-write grants can use the two append-only tables.
DO $grants$
DECLARE
    grantee_name text;
BEGIN
    FOR grantee_name IN
        SELECT DISTINCT grant_role.rolname
        FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
        JOIN pg_roles grant_role ON grant_role.oid = acl.grantee
        WHERE c.oid = to_regclass('import_batches')
          AND acl.grantee <> 0 AND acl.privilege_type = 'INSERT'
          AND grant_role.rolname <> current_user
    LOOP
        EXECUTE format('GRANT SELECT, INSERT ON TABLE import_preview_revisions, import_warning_acknowledgments TO %I', grantee_name);
    END LOOP;
END;
$grants$;
