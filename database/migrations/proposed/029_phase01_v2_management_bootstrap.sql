-- Requires candidate 025 and 027. Creating this function never grants an account any permission.
-- The migration owner calls it separately for an approved, existing Management account in UJI.
CREATE FUNCTION siris_bootstrap_management_uji(target_user UUID, target_warehouse UUID, request_id UUID)
RETURNS VOID LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    next_version INTEGER;
    event_id UUID;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('siris-management-administration:UJI'));
    IF request_id IS NULL THEN
        RAISE EXCEPTION 'An approved bootstrap correlation is required' USING ERRCODE='22023';
    END IF;
    IF EXISTS (SELECT 1 FROM audit_events WHERE warehouse_id=target_warehouse AND mode='UJI'
            AND action='account.bootstrap' AND outcome='SUCCESS' AND correlation_id=request_id
            AND context_safe->>'account_id'=target_user::text) THEN
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM audit_events WHERE action='account.bootstrap' AND outcome='SUCCESS'
            AND mode='UJI' AND (warehouse_id=target_warehouse OR correlation_id=request_id))
        OR EXISTS (SELECT 1 FROM account_permission_grants WHERE warehouse_id=target_warehouse AND mode='UJI'
            AND permission='permission.manage') THEN
        RAISE EXCEPTION 'Management administration has already been initialized for this scope' USING ERRCODE='23514';
    END IF;
    PERFORM 1 FROM users u JOIN user_warehouses a ON a.user_id=u.id
        JOIN warehouses w ON w.id=a.warehouse_id AND w.is_active
        WHERE u.id=target_user AND u.is_active AND u.role='MANAGEMENT' AND w.id=target_warehouse FOR UPDATE OF u;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Bootstrap requires an active Management account assigned to this UJI warehouse' USING ERRCODE='23514';
    END IF;
    INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission)
        SELECT target_user,target_warehouse,'UJI',p.permission
        FROM (VALUES ('account.manage'),('account.reset'),('scope.manage'),('permission.manage'),('audit.admin.read')) p(permission)
        ON CONFLICT DO NOTHING;
    UPDATE users SET access_version=access_version+1,
        updated_at=GREATEST(clock_timestamp(),updated_at + interval '1 microsecond')
        WHERE id=target_user RETURNING access_version INTO next_version;
    UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE user_id=target_user AND revoked_at IS NULL;
    INSERT INTO audit_events(warehouse_id,mode,action,outcome,correlation_id,actor_kind,context_safe)
        VALUES(target_warehouse,'UJI','account.bootstrap','SUCCESS',request_id,'SYSTEM',
            jsonb_build_object('account_id',target_user,'access_version',next_version))
        RETURNING id INTO event_id;
    INSERT INTO workflow_outbox(warehouse_id,mode,audit_event_id,account_id,subject_version)
        VALUES(target_warehouse,'UJI',event_id,target_user,next_version);
END;
$$;
REVOKE ALL ON FUNCTION siris_bootstrap_management_uji(UUID, UUID, UUID) FROM PUBLIC;

DO $grants$
DECLARE
    grantee_name text;
BEGIN
    FOR grantee_name IN
        SELECT DISTINCT r.rolname FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
        JOIN pg_roles r ON r.oid=acl.grantee
        WHERE c.oid=to_regclass('users') AND acl.privilege_type='UPDATE' AND r.rolname<>current_user
    LOOP
        EXECUTE format('GRANT SELECT, INSERT, DELETE ON account_permission_grants TO %I', grantee_name);
        EXECUTE format('REVOKE UPDATE, TRUNCATE ON account_permission_grants FROM %I', grantee_name);
        EXECUTE format('REVOKE ALL ON FUNCTION siris_bootstrap_management_uji(UUID, UUID, UUID) FROM %I', grantee_name);
    END LOOP;
END;
$grants$;
