import { describe, expect, it } from 'vitest';
import { stageError } from '../modules/imports/imports.routes.js';
import { StageError } from '../modules/imports/staging-contract.js';

describe('Pemetaan StageError ke respons API', () => {
  it('STAGING_FAILED tetap 500 generik', () => {
    const mapped = stageError(new StageError('STAGING_FAILED'));
    expect(mapped.statusCode).toBe(500);
    expect(mapped.code).toBe('STAGING_FAILED');
  });
});
