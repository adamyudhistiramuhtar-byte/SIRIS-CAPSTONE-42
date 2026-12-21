-- Preserve legacy snapshots/runs. Only explicitly declared UJI revisions are eligible.
ALTER TABLE stock_lines ADD COLUMN IF NOT EXISTS available_quantity NUMERIC(20,6);
ALTER TABLE count_sessions ADD COLUMN IF NOT EXISTS planned_material_ids UUID[];
ALTER TABLE reconciliation_lines ALTER COLUMN variance TYPE NUMERIC(21,6);
ALTER TABLE reconciliation_lines ADD COLUMN IF NOT EXISTS reason TEXT;

ALTER TABLE reconciliation_lines
    DROP CONSTRAINT IF EXISTS reconciliation_lines_status_check,
    DROP CONSTRAINT IF EXISTS ck_reconciliation_lines_side,
    DROP CONSTRAINT IF EXISTS ck_reconciliation_lines_status_value;

ALTER TABLE reconciliation_lines
    ADD CONSTRAINT reconciliation_lines_status_check CHECK (
        status IN ('MATCHED','DISCREPANCY','COUNT_MISSING','NOT_COUNTED','STOCK_MISSING','UOM_MISMATCH','OUTSIDE_COUNT_POPULATION')
    ),
    ADD CONSTRAINT ck_reconciliation_lines_side CHECK (
        stock_line_id IS NOT NULL OR count_line_id IS NOT NULL
        OR (status = 'STOCK_MISSING' AND reason IS NOT DISTINCT FROM 'BOTH_OBSERVATIONS_MISSING')
    ),
    ADD CONSTRAINT ck_reconciliation_lines_status_value CHECK (
        (status IN ('MATCHED','DISCREPANCY') AND stock_line_id IS NOT NULL AND count_line_id IS NOT NULL
            AND variance IS NOT NULL AND ((status = 'MATCHED' AND variance=0) OR (status='DISCREPANCY' AND variance<>0)))
        OR (status NOT IN ('MATCHED','DISCREPANCY') AND variance IS NULL)
    );

ALTER TABLE reconciliation_runs
    ADD COLUMN IF NOT EXISTS pair_fingerprint CHAR(64),
    ADD COLUMN IF NOT EXISTS pair_context JSONB,
    ADD COLUMN IF NOT EXISTS result_summary JSONB,
    ADD COLUMN IF NOT EXISTS writer_xid XID8;

ALTER TABLE reconciliation_runs ADD CONSTRAINT ck_reconciliation_fingerprinted_result CHECK (
    (pair_fingerprint IS NULL AND pair_context IS NULL AND result_summary IS NULL AND writer_xid IS NULL) OR
    (pair_fingerprint IS NOT NULL AND pair_fingerprint ~ '^[0-9a-f]{64}$' AND pair_context IS NOT NULL
      AND jsonb_typeof(pair_context)='object' AND result_summary IS NOT NULL
      AND jsonb_typeof(result_summary)='object' AND writer_xid IS NOT NULL AND commit_order IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_reconciliation_pair_rules
    ON reconciliation_runs(stock_snapshot_id,count_session_id,rule_version) WHERE pair_fingerprint IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_uji_inventory_source_revision
    ON import_batches(warehouse_id,cutoff_id,kind,(metadata->'inventory_basis'->>'scenario_ref'),
      (metadata->'inventory_basis'->>'population_ref'),(metadata->'inventory_basis'->>'revision'))
    WHERE mode='UJI' AND status='COMMITTED' AND kind IN ('STOCK','COUNT') AND metadata ? 'inventory_basis';

CREATE OR REPLACE FUNCTION protect_uji_inventory() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    fact JSONB;
    parent import_batches%ROWTYPE;
    source_batch UUID;
    parent_cutoff UUID;
    duplicate_material BOOLEAN;
BEGIN
    IF TG_OP = 'DELETE' THEN fact := to_jsonb(OLD); ELSE fact := to_jsonb(NEW); END IF;

    IF TG_TABLE_NAME IN ('stock_snapshots','count_sessions') THEN
        SELECT * INTO parent FROM import_batches WHERE id=(fact->>'batch_id')::uuid FOR SHARE;
        parent_cutoff := (fact->>'cutoff_id')::uuid;
    ELSIF TG_TABLE_NAME IN ('stock_lines','stock_support_rows') THEN
        SELECT b.* INTO parent FROM stock_snapshots s JOIN import_batches b ON b.id=s.batch_id
        WHERE s.id=(fact->>'snapshot_id')::uuid FOR SHARE OF b;
        SELECT cutoff_id INTO parent_cutoff FROM stock_snapshots WHERE id=(fact->>'snapshot_id')::uuid;
    ELSE
        SELECT b.* INTO parent FROM count_sessions s JOIN import_batches b ON b.id=s.batch_id
        WHERE s.id=(fact->>'session_id')::uuid FOR SHARE OF b;
        SELECT cutoff_id INTO parent_cutoff FROM count_sessions WHERE id=(fact->>'session_id')::uuid;
    END IF;

    -- An UPDATE cannot move a historical row to another parent to escape its scope.
    IF TG_OP = 'UPDATE' AND (
        to_jsonb(OLD)->>'batch_id' IS DISTINCT FROM fact->>'batch_id' OR
        to_jsonb(OLD)->>'snapshot_id' IS DISTINCT FROM fact->>'snapshot_id' OR
        to_jsonb(OLD)->>'session_id' IS DISTINCT FROM fact->>'session_id'
    ) THEN
        RAISE EXCEPTION 'Inventory parent relationship is immutable' USING ERRCODE='55000';
    END IF;

    IF parent.mode = 'UJI' THEN
        IF parent.status = 'COMMITTED' THEN
            RAISE EXCEPTION 'Committed UJI inventory is immutable' USING ERRCODE='55000';
        END IF;
        IF TG_OP <> 'DELETE' AND (
            parent_cutoff IS DISTINCT FROM parent.cutoff_id OR
            parent.kind IS DISTINCT FROM (CASE WHEN TG_TABLE_NAME LIKE 'stock_%' THEN 'STOCK' ELSE 'COUNT' END) OR
            NOT EXISTS (SELECT 1 FROM cutoff_contexts WHERE id=parent_cutoff
              AND warehouse_id=parent.warehouse_id AND mode=parent.mode)
        ) THEN
            RAISE EXCEPTION 'Inventory cutoff or source scope mismatch' USING ERRCODE='23514';
        END IF;
        IF TG_OP <> 'DELETE' AND TG_TABLE_NAME IN ('stock_lines','stock_support_rows','count_lines') THEN
            SELECT batch_id INTO source_batch FROM staging_rows WHERE id=(fact->>'source_row_id')::uuid;
            IF source_batch IS DISTINCT FROM parent.id THEN
                RAISE EXCEPTION 'Inventory row belongs to another import' USING ERRCODE='23514';
            END IF;
        END IF;
        IF TG_OP <> 'DELETE' AND TG_TABLE_NAME IN ('stock_lines','count_lines') THEN
            IF NOT EXISTS (SELECT 1 FROM materials WHERE id=NEW.material_id AND mode=parent.mode) THEN
                RAISE EXCEPTION 'Inventory material scope mismatch' USING ERRCODE='23514';
            END IF;
            PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_NAME),hashtext(parent.id::text));
            IF TG_TABLE_NAME = 'stock_lines' THEN
                SELECT EXISTS (SELECT 1 FROM stock_lines WHERE snapshot_id=NEW.snapshot_id
                  AND material_id=NEW.material_id AND id<>NEW.id) INTO duplicate_material;
            ELSE
                SELECT EXISTS (SELECT 1 FROM count_lines WHERE session_id=NEW.session_id
                  AND material_id=NEW.material_id AND id<>NEW.id) INTO duplicate_material;
            END IF;
            IF duplicate_material THEN
                RAISE EXCEPTION 'Inventory material already present in batch' USING ERRCODE='23505';
            END IF;
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

DO $guard$
DECLARE table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY['stock_snapshots','stock_lines','stock_support_rows','count_sessions','count_lines']
    LOOP
        EXECUTE format('CREATE TRIGGER trg_uji_inventory_guard BEFORE INSERT OR UPDATE OR DELETE ON %I
                        FOR EACH ROW EXECUTE FUNCTION protect_uji_inventory()', table_name);
    END LOOP;
END;
$guard$;

CREATE OR REPLACE FUNCTION protect_uji_reconciliation() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    run reconciliation_runs%ROWTYPE;
    fact JSONB;
    stock import_batches%ROWTYPE;
    counted import_batches%ROWTYPE;
BEGIN
    IF TG_OP = 'DELETE' THEN fact := to_jsonb(OLD); ELSE fact := to_jsonb(NEW); END IF;
    IF TG_TABLE_NAME = 'reconciliation_runs' THEN
        run := jsonb_populate_record(NULL::reconciliation_runs, fact);
    ELSE
        SELECT * INTO run FROM reconciliation_runs WHERE id=(fact->>'run_id')::uuid;
    END IF;
    SELECT b.* INTO stock FROM import_batches b JOIN stock_snapshots s ON s.batch_id=b.id WHERE s.id=run.stock_snapshot_id;
    SELECT b.* INTO counted FROM import_batches b JOIN count_sessions s ON s.batch_id=b.id WHERE s.id=run.count_session_id;

    IF TG_OP <> 'INSERT' THEN
        IF EXISTS (
            SELECT 1 FROM reconciliation_runs r JOIN stock_snapshots s ON s.id=r.stock_snapshot_id
            JOIN import_batches b ON b.id=s.batch_id JOIN count_sessions cs ON cs.id=r.count_session_id
            JOIN import_batches cb ON cb.id=cs.batch_id
            WHERE (b.mode='UJI' OR cb.mode='UJI') AND
              (r.id=(to_jsonb(OLD)->>'run_id')::uuid OR (TG_TABLE_NAME='reconciliation_runs' AND r.id=OLD.id))
        ) OR stock.mode='UJI' OR counted.mode='UJI' THEN
            RAISE EXCEPTION 'UJI reconciliation results are immutable' USING ERRCODE='55000';
        END IF;
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;
    IF stock.mode='UJI' OR counted.mode='UJI' THEN
        IF stock.mode IS DISTINCT FROM 'UJI' OR counted.mode IS DISTINCT FROM 'UJI'
            OR stock.kind IS DISTINCT FROM 'STOCK' OR counted.kind IS DISTINCT FROM 'COUNT'
            OR stock.status IS DISTINCT FROM 'COMMITTED' OR counted.status IS DISTINCT FROM 'COMMITTED'
            OR stock.warehouse_id IS DISTINCT FROM counted.warehouse_id OR stock.cutoff_id IS DISTINCT FROM counted.cutoff_id
            OR run.pair_fingerprint IS NULL OR run.writer_xid IS DISTINCT FROM pg_current_xact_id()
            OR run.pair_context->>'warehouse_id' IS DISTINCT FROM stock.warehouse_id::text
            OR run.pair_context->>'mode' IS DISTINCT FROM stock.mode
            OR run.pair_context->>'stock_batch_id' IS DISTINCT FROM stock.id::text
            OR run.pair_context->>'count_batch_id' IS DISTINCT FROM counted.id::text
            OR run.pair_context->>'cutoff_id' IS DISTINCT FROM stock.cutoff_id::text
            OR NOT EXISTS (
                SELECT 1 FROM stock_snapshots s JOIN count_sessions cs ON cs.cutoff_id=s.cutoff_id
                JOIN cutoff_contexts c ON c.id=s.cutoff_id
                WHERE s.id=run.stock_snapshot_id AND cs.id=run.count_session_id
                  AND c.id=stock.cutoff_id AND c.warehouse_id=stock.warehouse_id AND c.mode=stock.mode
            ) THEN
            RAISE EXCEPTION 'Reconciliation sources or write transaction are invalid' USING ERRCODE='23514';
        END IF;
        IF TG_TABLE_NAME = 'reconciliation_lines' THEN
            IF (NEW.stock_line_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM stock_lines WHERE id=NEW.stock_line_id AND snapshot_id=run.stock_snapshot_id AND material_id=NEW.material_id
            )) OR (NEW.count_line_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM count_lines WHERE id=NEW.count_line_id AND session_id=run.count_session_id AND material_id=NEW.material_id
            )) OR NOT EXISTS (SELECT 1 FROM materials WHERE id=NEW.material_id AND mode='UJI') THEN
                RAISE EXCEPTION 'Reconciliation line provenance mismatch' USING ERRCODE='23514';
            END IF;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_uji_reconciliation_run_guard BEFORE INSERT OR UPDATE OR DELETE ON reconciliation_runs
    FOR EACH ROW EXECUTE FUNCTION protect_uji_reconciliation();
CREATE TRIGGER trg_uji_reconciliation_line_guard BEFORE INSERT OR UPDATE OR DELETE ON reconciliation_lines
    FOR EACH ROW EXECUTE FUNCTION protect_uji_reconciliation();

CREATE UNIQUE INDEX IF NOT EXISTS uq_uji_inventory_revision_successor
    ON import_batches(warehouse_id,cutoff_id,kind,(metadata->'inventory_basis'->>'scenario_ref'),
      (metadata->'inventory_basis'->>'population_ref'),(metadata->'inventory_basis'->>'supersedes_revision'))
    WHERE mode='UJI' AND status='COMMITTED' AND kind IN ('STOCK','COUNT')
      AND metadata->'inventory_basis'->>'supersedes_revision' IS NOT NULL;

CREATE OR REPLACE FUNCTION uji_inventory_revision_superseded(source import_batches) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM import_batches b
        WHERE b.warehouse_id=source.warehouse_id AND b.cutoff_id=source.cutoff_id AND b.kind=source.kind
          AND b.mode='UJI' AND source.mode='UJI' AND b.status='COMMITTED'
          AND b.metadata->'inventory_basis'->>'scenario_ref'=source.metadata->'inventory_basis'->>'scenario_ref'
          AND b.metadata->'inventory_basis'->>'population_ref'=source.metadata->'inventory_basis'->>'population_ref'
          AND b.metadata->'inventory_basis'->>'supersedes_revision'=source.metadata->'inventory_basis'->>'revision'
    );
$$;

CREATE OR REPLACE FUNCTION require_inventory_revision_target() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE target TEXT := NEW.metadata->'inventory_basis'->>'supersedes_revision';
BEGIN
    IF NEW.mode='UJI' AND NEW.kind IN ('STOCK','COUNT') AND NEW.status='COMMITTED' AND target IS NOT NULL THEN
        IF TG_OP='UPDATE' AND OLD.status='COMMITTED' THEN RETURN NEW; END IF;
        PERFORM pg_advisory_xact_lock(hashtext('inventory-import:UJI:'||NEW.warehouse_id||':'||NEW.kind),hashtext(NEW.cutoff_id::text));
        IF target=NEW.metadata->'inventory_basis'->>'revision' OR NOT EXISTS (
            SELECT 1 FROM import_batches b
            WHERE b.warehouse_id=NEW.warehouse_id AND b.cutoff_id=NEW.cutoff_id AND b.kind=NEW.kind
              AND b.mode='UJI' AND b.status='COMMITTED'
              AND b.metadata->'inventory_basis'->>'scenario_ref'=NEW.metadata->'inventory_basis'->>'scenario_ref'
              AND b.metadata->'inventory_basis'->>'population_ref'=NEW.metadata->'inventory_basis'->>'population_ref'
              AND b.metadata->'inventory_basis'->>'revision'=target
        ) THEN
            RAISE EXCEPTION 'Inventory revision target is invalid' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_uji_inventory_revision_target BEFORE INSERT OR UPDATE OF status ON import_batches
    FOR EACH ROW EXECUTE FUNCTION require_inventory_revision_target();
