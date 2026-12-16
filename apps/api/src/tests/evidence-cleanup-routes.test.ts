import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequireAuth } from '../auth/auth.middleware.js';
import { SESSION_COOKIE } from '../auth/auth.service.js';
import type { AuthRepository, AuthSessionRecord } from '../auth/auth.types.js';
import { correlationIdMiddleware } from '../middleware/correlation-id.js';
import { errorHandler } from '../middleware/error-handler.js';
import { createEvidenceRouter } from '../modules/evidence/evidence.routes.js';
import { PrivateEvidenceStorage } from '../modules/evidence/private-evidence-storage.js';
import type { UserRole } from '@siris/contracts';

const HOUR_MS = 60 * 60 * 1000;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe('Evidence UC-11: cleanup berkas yatim', () => {
  let root: string;
  let storeDir: string;
  let referenced: string[];
  let audits: unknown[][];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'siris-evidence-cleanup-'));
    storeDir = join(root, 'store');
    await mkdir(storeDir, { mode: 0o700 });
    referenced = [];
    audits = [];
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function file(ageMs: number): Promise<string> {
    const key = randomUUID();
    const path = join(storeDir, key);
    await writeFile(path, 'uji', { mode: 0o600 });
    const modified = new Date(Date.now() - ageMs);
    await utimes(path, modified, modified);
    return key;
  }

  const exists = (key: string) => access(join(storeDir, key)).then(() => true, () => false);

  function cleanup(role: UserRole = 'WAREHOUSE', body: object = { confirmation: 'CLEANUP_UJI' }) {
    const token = `tok-${randomUUID()}`;
    const record: AuthSessionRecord = {
      sessionId: randomUUID(),
      actor: {
        accountId: randomUUID(), username: 'uji_cleanup', displayName: 'Akun UJI', role,
        warehouses: [{ id: '00000000-0000-4000-8000-0000000000a1', code: 'WH-01', name: 'Gudang 1' }],
      },
      csrfHash: sha256('csrf-uji'),
      expiresAt: new Date(Date.now() + HOUR_MS),
    };
    const repository: AuthRepository = {
      findActiveUser: async () => null,
      createSession: async () => undefined,
      findSession: async (tokenHash) => (tokenHash === sha256(token) ? record : null),
      touchSession: async () => undefined,
      revokeSession: async () => undefined,
    };
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM evidence')) return { rows: referenced.map((key) => ({ key })) };
      if (sql.includes('INSERT INTO audit_events')) audits.push(params);
      return { rowCount: 1, rows: [{}] };
    };
    const app = express();
    app.use(correlationIdMiddleware);
    app.use(express.json());
    app.use(createEvidenceRouter({
      getPool: () => ({ query }) as never,
      storage: new PrivateEvidenceStorage(storeDir, () => undefined),
      authenticate: createRequireAuth(repository, true),
      csrf: (_req, _res, next) => next(),
    }));
    app.use(errorHandler);
    return request(app).post('/evidence/cleanup').set('Cookie', `${SESSION_COOKIE}=${token}`).send(body);
  }

  it('menghapus berkas yatim yang lebih tua dari satu jam', async () => {
    const old = await file(2 * HOUR_MS);
    const response = await cleanup();
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(await exists(old)).toBe(false);
  });

  it('tidak menghapus berkas yatim yang masih baru (upload sedang berjalan)', async () => {
    const inFlight = await file(0);
    const almostExpired = await file(HOUR_MS - 60_000);
    const response = await cleanup();
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.removed_objects).toBe(0);
    expect(await exists(inFlight)).toBe(true);
    expect(await exists(almostExpired)).toBe(true);
  });

  it('tidak menghapus berkas yang punya baris evidence, setua apa pun', async () => {
    const kept = await file(48 * HOUR_MS);
    referenced = [kept];
    const response = await cleanup();
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.removed_objects).toBe(0);
    expect(await exists(kept)).toBe(true);
  });

  it.each(['PURCHASING', 'PRODUCTION'] as const)('%s tetap ditolak 403 tanpa menghapus atau mengaudit', async (role) => {
    const old = await file(2 * HOUR_MS);
    const response = await cleanup(role);
    expect(response.status).toBe(403);
    expect(await exists(old)).toBe(true);
    expect(audits).toHaveLength(0);
  });

  it('konfirmasi yang salah tetap ditolak 400 tanpa menghapus atau mengaudit', async () => {
    const old = await file(2 * HOUR_MS);
    const response = await cleanup('WAREHOUSE', { confirmation: 'SALAH' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_CLEANUP_CONFIRMATION');
    expect(await exists(old)).toBe(true);
    expect(audits).toHaveLength(0);
  });

  it('respons tetap {status, removed_objects} dan skipped_recent hanya masuk audit', async () => {
    await file(2 * HOUR_MS);
    await file(3 * HOUR_MS);
    await file(0);
    referenced = [await file(5 * HOUR_MS)];
    const response = await cleanup();
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toEqual({ status: 'CLEANED', removed_objects: 2 });
    expect(audits).toHaveLength(1);
    expect(audits[0]?.[4]).toBe('evidence.cleanup');
    expect(audits[0]?.[5]).toBe('SUCCESS');
    expect(JSON.parse(String(audits[0]?.[8]))).toEqual({ removed_objects: 2, skipped_recent: 1 });
  });
});
