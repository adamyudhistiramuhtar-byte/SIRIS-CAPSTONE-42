import type { ImportKind, UserRole } from '@siris/contracts';
import { requireImportPermission, requirePermission } from '../../auth/permissions.js';
import { ForbiddenError } from '../../errors/app-error.js';

export function requireCorrectionOwner(role: UserRole, kind: ImportKind, actorId: string, sourceOwnerId: string | null): void {
  requirePermission(role, 'correction.request');
  requireImportPermission(role, kind);
  if (actorId !== sourceOwnerId) throw new ForbiddenError();
}
