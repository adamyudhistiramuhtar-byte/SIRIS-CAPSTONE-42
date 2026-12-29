import { describe, it, expect } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findRepositoryRoot, loadEnv } from '../config/env.js';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(testDirectory, '../../../..');

describe('Environment Configuration Validation Tests', () => {
  it('menemukan root repository dari layout source dan hasil build workspace', () => {
    expect(findRepositoryRoot(resolve(repositoryRoot, 'apps/api/src/config'))).toBe(repositoryRoot);
    expect(findRepositoryRoot(resolve(repositoryRoot, 'apps/api/dist/config'))).toBe(repositoryRoot);
  });

  it('Harus memuat nilai default yang aman saat env kosong', () => {
    const loaded = loadEnv({});

    expect(loaded.NODE_ENV).toBe('development');
    expect(loaded.PORT).toBe(3001);
    expect(loaded.APP_TIMEZONE).toBe('Asia/Jakarta');
    expect(loaded.ALLOWED_ORIGIN).toBe('http://localhost:5173');
    expect(loaded.API_PREFIX).toBe('/api/v1');
    expect(loaded.SIRIS_UJI_IMPORT_MAX_BYTES).toBe(0);
    expect(loaded.SIRIS_UJI_PREVIEW_TTL_SECONDS).toBe(0);
  });

  it('Harus menolak konfigurasi PORT yang tidak valid', () => {
    expect(() => {
      loadEnv({ PORT: 'invalid-port' });
    }).toThrow(/Environment validation failed/);
  });

  it('Harus menolak konfigurasi NODE_ENV di luar enum', () => {
    expect(() => {
      loadEnv({ NODE_ENV: 'staging' });
    }).toThrow(/Environment validation failed/);
  });

  it('menonaktifkan auth UJI secara default dan menolak UJI pada production', () => {
    expect(loadEnv({}).SIRIS_UJI_AUTH_ENABLED).toBe(false);
    expect(() => loadEnv({ NODE_ENV: 'production', SIRIS_UJI_AUTH_ENABLED: 'true' })).toThrow(/tidak boleh diaktifkan pada production/);
  });

  it('menolak wildcard origin karena cookie dikirim dengan credentials', () => {
    expect(() => loadEnv({ ALLOWED_ORIGIN: '*' })).toThrow(/tidak boleh wildcard/);
    expect(() => loadEnv({ ALLOWED_ORIGIN: 'http://localhost:5173, *' })).toThrow(
      /tidak boleh wildcard/,
    );
  });

  it('memerlukan profil staging, origin HTTPS, cookie aman, dan target database terdaftar', () => {
    const database = new URL('postgresql://test_role@127.0.0.1:55432/siris_staging_uji_gate');
    database.password = 'example';
    const staging = {
      NODE_ENV: 'production',
      SIRIS_DEPLOYMENT_ENV: 'staging',
      SIRIS_STAGING_DATABASE: 'siris_staging_uji_gate',
      SIRIS_UJI_AUTH_ENABLED: 'true',
      SIRIS_SESSION_COOKIE_SECURE: 'true',
      ALLOWED_ORIGIN: 'https://stage.siris.example',
      DATABASE_URL: database.href,
    };
    expect(loadEnv(staging).SIRIS_UJI_AUTH_ENABLED).toBe(true);
    expect(() => loadEnv({ ...staging, NODE_ENV: 'development' })).toThrow(/Staging UJI/);
    expect(() => loadEnv({ ...staging, SIRIS_SESSION_COOKIE_SECURE: 'false' })).toThrow(/Staging UJI/);
    expect(() => loadEnv({ ...staging, ALLOWED_ORIGIN: 'http://stage.siris.example' })).toThrow(/HTTPS/);
    expect(() => loadEnv({
      ...staging, DATABASE_URL: staging.DATABASE_URL.replace('siris_staging_uji_gate', 'siris_dev_mitra_actual'),
    })).toThrow(/database UJI staging/);
  });
});
