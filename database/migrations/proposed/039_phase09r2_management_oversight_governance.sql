ALTER TABLE account_permission_grants
  DROP CONSTRAINT account_permission_grants_permission_check,
  ADD CONSTRAINT account_permission_grants_permission_check CHECK (permission IN (
    'account.manage','account.reset','scope.manage','permission.manage','audit.admin.read',
    'revision.approve','damage.verify','damage.oversight.read','supplier.case.verify_physical','supplier.case.verify_evaluation',
    'recommendation.assign','recommendation.verify','kpi.config.propose','kpi.config.approve'
  ));

-- Policies recorded before this migration retain their original, unavailable reason.
ALTER TABLE supplier_kpi_policies
  ADD COLUMN proposal_reason TEXT,
  ADD CONSTRAINT ck_kpi_proposal_reason CHECK (proposal_reason IS NULL OR char_length(btrim(proposal_reason)) BETWEEN 1 AND 500);
