import type { DelegatedPermission, Permission, WarehouseScope } from '@siris/contracts';
import type { PoolClient } from 'pg';
import { requirePermission } from '../../auth/permissions.js';
import { requireScopedGrant } from '../../auth/scoped-permissions.js';
import { lockCurrentSessionScope, type ScopedSessionIdentity } from '../../auth/session-scope.js';
import { ForbiddenError } from '../../errors/app-error.js';

type WorkflowAccessPolicy = { capability: Permission; delegated: false } |
  { capability: DelegatedPermission; delegated: true };

const workflowAccess = {
  'correction.review': { capability: 'revision.approve', delegated: true },
  'damage.report': { capability: 'damage.report', delegated: false },
  'damage.verify': { capability: 'damage.verify', delegated: true },
  'supplier.case.resolve': { capability: 'case.supplier_follow_up', delegated: false },
  'supplier.case.verify_physical': { capability: 'supplier.case.verify_physical', delegated: true },
  'supplier.case.verify_evaluation': { capability: 'supplier.case.verify_evaluation', delegated: true },
  'supplier.disposition.decide': { capability: 'supplier.disposition.decide', delegated: false },
  'supplier.return.manage': { capability: 'supplier.return.manage', delegated: false },
  'recommendation.assign': { capability: 'recommendation.assign', delegated: true },
  'recommendation.respond': { capability: 'recommendation.respond', delegated: false },
  'recommendation.verify': { capability: 'recommendation.verify', delegated: true },
  'kpi.config.propose': { capability: 'kpi.config.propose', delegated: true },
  'kpi.config.approve': { capability: 'kpi.config.approve', delegated: true },
} as const satisfies Record<string, WorkflowAccessPolicy>;

/** Authorize the action and lock the grant before using a separately scoped domain resource. */
export async function lockWorkflowPermission(
  client: PoolClient, session: ScopedSessionIdentity, scope: WarehouseScope, action: keyof typeof workflowAccess,
) {
  const rule = workflowAccess[action];
  if (!rule) throw new ForbiddenError();
  if (rule.delegated) await requireScopedGrant(client, session, scope, rule.capability);
  else {
    requirePermission(session.role, rule.capability);
    await lockCurrentSessionScope(client, session, scope);
  }
}

/** Pass the stored submitter/maker ID, not a role or request field. */
export function requireDistinctDecisionActor(deciderId: string, submittedBy: string | null): void {
  if (!submittedBy || deciderId === submittedBy) throw new ForbiddenError('Verifikasi memerlukan akun yang berbeda dari pengaju.');
}
