-- 018_reconciliation_commit_order_grants.sql
-- Migration 017 introduced reconciliation_commit_sequence, but when the DDL role is not
-- siris_migrator the ALTER DEFAULT PRIVILEGES grant to the runtime role does not fire.
-- Mirror the DML privileges the runtime role already holds on reconciliation_runs onto the
-- new allocator table so commit_order allocation works under least privilege.
-- Forward-only and idempotent: GRANT is safe to repeat and the loop is empty when no
-- non-owner role holds INSERT on reconciliation_runs.

DO $$
DECLARE
    grantee_name TEXT;
BEGIN
    FOR grantee_name IN
        SELECT DISTINCT acl.grantee::regrole::text
        FROM pg_class c
        CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
        WHERE c.oid = to_regclass('public.reconciliation_runs')
          AND acl.grantee <> 0
          AND acl.privilege_type = 'INSERT'
          AND acl.grantee::regrole::text <> current_user
    LOOP
        EXECUTE format(
            'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reconciliation_commit_sequence TO %I',
            grantee_name
        );
    END LOOP;
END;
$$;
