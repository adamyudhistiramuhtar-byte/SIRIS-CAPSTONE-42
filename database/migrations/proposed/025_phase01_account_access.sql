-- Unregistered Phase 01 v2.0 candidate. Requires canonical 001 and 004.
-- Recorded variants must be reconciled by the schema owner through a forward migration.
ALTER TABLE users ADD COLUMN access_version INTEGER NOT NULL DEFAULT 1 CHECK (access_version > 0);
ALTER TABLE users ADD CONSTRAINT ck_users_four_business_roles
    CHECK (role IN ('WAREHOUSE','PURCHASING','PRODUCTION','MANAGEMENT'));

CREATE INDEX idx_user_warehouses_by_warehouse ON user_warehouses (warehouse_id, user_id);

CREATE TABLE account_permission_grants (
    user_id UUID NOT NULL,
    warehouse_id UUID NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode = 'UJI'),
    permission VARCHAR(64) NOT NULL CHECK (permission IN (
        'account.manage','account.reset','scope.manage','permission.manage','audit.admin.read',
        'revision.approve','damage.verify','supplier.case.verify_physical','supplier.case.verify_evaluation',
        'recommendation.assign','recommendation.verify','kpi.config.propose','kpi.config.approve'
    )),
    granted_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, warehouse_id, mode, permission),
    FOREIGN KEY (user_id, warehouse_id) REFERENCES user_warehouses(user_id, warehouse_id) ON DELETE RESTRICT,
    CHECK (granted_by IS DISTINCT FROM user_id)
);
CREATE INDEX idx_account_grant_scope ON account_permission_grants (warehouse_id, mode, permission, user_id);

CREATE FUNCTION siris_check_granted_role() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM users WHERE id = NEW.user_id AND is_active AND role = CASE
            WHEN NEW.permission IN ('damage.verify', 'supplier.case.verify_physical') THEN 'WAREHOUSE'
            ELSE 'MANAGEMENT' END
    ) THEN
        RAISE EXCEPTION 'Permission grant does not match an eligible account role' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_account_permission_role BEFORE INSERT OR UPDATE ON account_permission_grants
    FOR EACH ROW EXECUTE FUNCTION siris_check_granted_role();

CREATE FUNCTION siris_require_revoked_incompatible_grants() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM account_permission_grants g WHERE g.user_id=NEW.id AND (
            NOT NEW.is_active OR NEW.role <> CASE
                WHEN g.permission IN ('damage.verify', 'supplier.case.verify_physical') THEN 'WAREHOUSE'
                ELSE 'MANAGEMENT' END
        )
    ) THEN
        RAISE EXCEPTION 'Revoke incompatible grants before changing account access' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_account_access_role_change BEFORE UPDATE OF role, is_active ON users
    FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role OR OLD.is_active IS DISTINCT FROM NEW.is_active)
    EXECUTE FUNCTION siris_require_revoked_incompatible_grants();
