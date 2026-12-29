import { FOUNDATION_ERROR_CODES, type CaseAction, type CaseState } from '@siris/contracts';
import { ConflictError, ValidationError } from '../../errors/app-error.js';

const transitions: Partial<Record<CaseAction, Partial<Record<CaseState, CaseState>>>> = {
  ASSIGN: { OPEN: 'INVESTIGATING' },
  REQUEST_RESPONSE: { INVESTIGATING: 'WAITING_RESPONSE' },
  RESUME: { WAITING_RESPONSE: 'INVESTIGATING' },
  START_RESOLUTION: { INVESTIGATING: 'IN_RESOLUTION', WAITING_RESPONSE: 'IN_RESOLUTION' },
  SUBMIT_REVIEW: { IN_RESOLUTION: 'READY_FOR_REVIEW' },
  RETURN_TO_INVESTIGATION: { READY_FOR_REVIEW: 'INVESTIGATING' },
  RECORD_SUPPLIER_FOLLOW_UP: {
    INVESTIGATING: 'INVESTIGATING', WAITING_RESPONSE: 'WAITING_RESPONSE', IN_RESOLUTION: 'IN_RESOLUTION',
  },
};

const needsSop = new Set<CaseAction>(['RESOLVE', 'REOPEN', 'CANCEL', 'RETURN_TO_INVESTIGATION']);

/** Call after scope, object and action authorization. A same-state action still increments version. */
export function nextCaseState(state: CaseState, action: CaseAction, reason: string): CaseState {
  if (!reason.trim()) throw new ValidationError('Alasan tindakan wajib diisi.', [{ field: 'reason', code: 'REQUIRED' }]);
  if (needsSop.has(action)) {
    throw new ConflictError('Tindakan menunggu persetujuan SOP dan kewenangan pemeriksa.',
      FOUNDATION_ERROR_CODES.approvalRequired);
  }
  const next = transitions[action]?.[state];
  if (!next) throw new ConflictError('Tindakan tidak tersedia pada state ini.', FOUNDATION_ERROR_CODES.stateConflict);
  return next;
}
