-- Preserve legacy rows. New reference snapshots and corrections are additive.
ALTER TABLE inbound_references
    ADD COLUMN IF NOT EXISTS material_code_at_import TEXT,
    ADD COLUMN IF NOT EXISTS supplier_code_at_import TEXT,
    ADD COLUMN IF NOT EXISTS supplier_name_at_import TEXT,
    ADD COLUMN IF NOT EXISTS release_date DATE;

ALTER TABLE receiving_events
    ADD COLUMN IF NOT EXISTS supersedes_receiving_id UUID,
    ADD COLUMN IF NOT EXISTS correction_event_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_receiving_scoped_id ON receiving_events (inbound_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_receiving_correction_target
    ON receiving_events (supersedes_receiving_id) WHERE supersedes_receiving_id IS NOT NULL;

DO $guards$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='receiving_events'::regclass AND conname='fk_receiving_scoped_correction') THEN
        ALTER TABLE receiving_events ADD CONSTRAINT fk_receiving_scoped_correction
            FOREIGN KEY (inbound_id, supersedes_receiving_id) REFERENCES receiving_events(inbound_id, id) ON DELETE RESTRICT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='receiving_events'::regclass AND conname='ck_receiving_correction_shape') THEN
        ALTER TABLE receiving_events ADD CONSTRAINT ck_receiving_correction_shape CHECK (
            (supersedes_receiving_id IS NULL AND correction_event_at IS NULL)
            OR (supersedes_receiving_id IS NOT NULL AND correction_event_at IS NOT NULL
                AND supersedes_receiving_id <> id AND NOT is_closing AND closing_reference IS NULL
                AND correction_event_at > received_at)
        );
    END IF;
END;
$guards$;

CREATE OR REPLACE FUNCTION check_uji_inbound_event() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
    anchor inbound_references%ROWTYPE;
    target receiving_events%ROWTYPE;
BEGIN
    SELECT * INTO anchor FROM inbound_references WHERE id=NEW.inbound_id;
    IF anchor.mode IS DISTINCT FROM 'UJI' THEN
        IF TG_TABLE_NAME = 'receiving_events' AND to_jsonb(NEW)->>'supersedes_receiving_id' IS NOT NULL THEN
            RAISE EXCEPTION 'Receiving correction requires UJI scope' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('inbound:UJI:' || anchor.warehouse_id::text), hashtext(anchor.source_ref));
    IF EXISTS (SELECT 1 FROM receiving_events e WHERE e.inbound_id=NEW.inbound_id AND e.is_closing) THEN
        RAISE EXCEPTION 'Inbound already closed' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME = 'commitment_events' THEN
        IF NEW.event_type = 'CHANGE' AND NOT EXISTS (
            SELECT 1 FROM commitment_events c WHERE c.inbound_id=NEW.inbound_id AND c.event_type='INITIAL'
                AND c.event_at <= NEW.event_at
        ) THEN
            RAISE EXCEPTION 'Commitment requires a preceding initial event' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.supersedes_receiving_id IS NOT NULL THEN
        SELECT * INTO target FROM receiving_events
            WHERE id=NEW.supersedes_receiving_id AND inbound_id=NEW.inbound_id;
        IF NOT FOUND OR target.is_closing OR target.received_at IS DISTINCT FROM NEW.received_at
            OR target.uom IS DISTINCT FROM NEW.uom OR anchor.uom IS DISTINCT FROM NEW.uom
            OR NEW.correction_event_at <= COALESCE(target.correction_event_at, target.received_at) THEN
            RAISE EXCEPTION 'Invalid receiving correction' USING ERRCODE='23514';
        END IF;
    END IF;
    IF NEW.is_closing AND (
        btrim(COALESCE(NEW.closing_reference,'')) = ''
        OR EXISTS (SELECT 1 FROM receiving_events e WHERE e.inbound_id=NEW.inbound_id
                   AND COALESCE(e.correction_event_at,e.received_at) > NEW.received_at)
        OR EXISTS (SELECT 1 FROM commitment_events c WHERE c.inbound_id=NEW.inbound_id
                   AND c.event_at > NEW.received_at)
    ) THEN
        RAISE EXCEPTION 'Invalid inbound closing' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION protect_uji_inbound_history() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
    old_fact JSONB := to_jsonb(OLD);
    new_fact JSONB;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        new_fact := to_jsonb(NEW);
    END IF;
    IF old_fact->>'mode' = 'UJI' OR new_fact->>'mode' = 'UJI' OR EXISTS (
        SELECT 1 FROM inbound_references WHERE mode='UJI'
        AND id IN ((old_fact->>'inbound_id')::uuid, (new_fact->>'inbound_id')::uuid)
    ) THEN
        RAISE EXCEPTION 'UJI inbound facts are append-only' USING ERRCODE='55000';
    END IF;
    IF new_fact->>'supersedes_receiving_id' IS NOT NULL OR new_fact->>'correction_event_at' IS NOT NULL THEN
        RAISE EXCEPTION 'Receiving correction requires a new UJI event' USING ERRCODE='55000';
    END IF;
    IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
    RETURN OLD;
END;
$$;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='commitment_events'::regclass AND tgname='trg_commitment_lifecycle') THEN
        CREATE TRIGGER trg_commitment_lifecycle BEFORE INSERT ON commitment_events
            FOR EACH ROW EXECUTE FUNCTION check_uji_inbound_event();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='receiving_events'::regclass AND tgname='trg_receiving_lifecycle') THEN
        CREATE TRIGGER trg_receiving_lifecycle BEFORE INSERT ON receiving_events
            FOR EACH ROW EXECUTE FUNCTION check_uji_inbound_event();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='receiving_events'::regclass AND tgname='trg_receiving_immutable') THEN
        CREATE TRIGGER trg_receiving_immutable BEFORE UPDATE OR DELETE ON receiving_events
            FOR EACH ROW EXECUTE FUNCTION protect_uji_inbound_history();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='commitment_events'::regclass AND tgname='trg_commitment_immutable') THEN
        CREATE TRIGGER trg_commitment_immutable BEFORE UPDATE OR DELETE ON commitment_events
            FOR EACH ROW EXECUTE FUNCTION protect_uji_inbound_history();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='inbound_references'::regclass AND tgname='trg_expected_immutable') THEN
        CREATE TRIGGER trg_expected_immutable BEFORE UPDATE OR DELETE ON inbound_references
            FOR EACH ROW EXECUTE FUNCTION protect_uji_inbound_history();
    END IF;
END;
$guard$;
