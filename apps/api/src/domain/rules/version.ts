import { FOUNDATION_ERROR_CODES } from '@siris/contracts';
import { ConflictError, ValidationError } from '../../errors/app-error.js';

export function requireExpectedVersion(expected: number, current: number): void {
  if (!Number.isInteger(expected) || expected < 1 || expected > 2_147_483_647) {
    throw new ValidationError('Versi objek tidak valid.', [{ field: 'expected_version', code: 'INVALID_VERSION' }]);
  }
  if (expected !== current) {
    throw new ConflictError('Objek telah berubah. Ambil versi terbaru sebelum mencoba lagi.',
      FOUNDATION_ERROR_CODES.staleVersion, [{
        field: 'expected_version', code: FOUNDATION_ERROR_CODES.staleVersion, current_version: current,
      }]);
  }
}
