import { describe, expect, it } from 'vitest';
import { stageError } from '../modules/imports/imports.routes.js';
import { StageError } from '../modules/imports/staging-contract.js';

describe('Pemetaan StageError ke respons API (B2.4)', () => {
  it('CUTOFF_UNVERIFIED menjadi 422 dengan kode dan pesan yang sama seperti jalur commit', () => {
    const mapped = stageError(new StageError('CUTOFF_UNVERIFIED', 'corr-1', 'batch-1'));
    expect(mapped.statusCode).toBe(422);
    expect(mapped.code).toBe('CUTOFF_UNVERIFIED');
    expect(mapped.message).toBe('Cutoff UJI tidak ditemukan.');
  });

  it('pesan CUTOFF_UNVERIFIED tidak membocorkan detail internal database', () => {
    const mapped = stageError(new StageError('CUTOFF_UNVERIFIED'));
    expect(mapped.message).not.toMatch(/foreign key|constraint|cutoff_contexts|23503|import_batches/i);
    expect(mapped.details).toBeUndefined();
  });

  it('STAGING_FAILED tetap 500 generik', () => {
    const mapped = stageError(new StageError('STAGING_FAILED'));
    expect(mapped.statusCode).toBe(500);
    expect(mapped.code).toBe('STAGING_FAILED');
  });
});
