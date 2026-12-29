-- Keep the established actor/action/key uniqueness and historical replay rows.
-- Scope and request hash are populated together by migrated DB-only operations.
ALTER TABLE idempotency_records
    ADD COLUMN warehouse_id UUID REFERENCES warehouses(id) ON DELETE RESTRICT,
    ADD COLUMN mode VARCHAR(16),
    ADD COLUMN request_hash VARCHAR(64),
    ADD CONSTRAINT ck_idempotency_request_scope CHECK (
        (warehouse_id IS NULL AND mode IS NULL AND request_hash IS NULL)
        OR (
            warehouse_id IS NOT NULL AND mode IS NOT NULL AND request_hash IS NOT NULL
            AND mode IN ('UJI', 'ACTUAL') AND request_hash ~ '^[0-9a-f]{64}$'
        )
    );
