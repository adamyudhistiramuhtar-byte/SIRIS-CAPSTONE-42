import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express, { type RequestHandler } from 'express';
import sharp from 'sharp';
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

const WH_A = '00000000-0000-4000-8000-0000000000a1';
const WH_B = '00000000-0000-4000-8000-0000000000b2';
const STOCK_LINE_UJI = '00000000-0000-4000-8000-000000000101';
const STOCK_LINE_ACTUAL = '00000000-0000-4000-8000-000000000102';
const SNAPSHOT_ID = '00000000-0000-4000-8000-000000000201';
const MAX_BYTES = 5_242_880;

type StoredRow = {
  id: string; stock_line_id: string; file_name: string; media_type: 'image/png';
  size_bytes: string; file_hash: string; private_storage_key: string;
  warehouse_id: string; mode: 'UJI' | 'ACTUAL';
};

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function session(role: UserRole, warehouseIds: string[]): AuthSessionRecord {
  return {
    sessionId: randomUUID(),
    actor: {
      accountId: randomUUID(), username: `uji_${role.toLowerCase()}`, displayName: `Akun ${role} UJI`, role,
      warehouses: warehouseIds.map((id, index) => ({ id, code: `WH-0${index + 1}`, name: `Gudang ${index + 1}` })),
    },
    csrfHash: sha256('csrf-uji'),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };
}

/** Repository sesi palsu: token -> sesi. Tidak ada akses database. */
function sessionRepository(sessions: Map<string, AuthSessionRecord>): AuthRepository {
  return {
    findActiveUser: async () => null,
    createSession: async () => undefined,
    findSession: async (tokenHash) => sessions.get(tokenHash) ?? null,
    touchSession: async () => undefined,
    revokeSession: async () => undefined,
  };
}

/**
 * Pool palsu yang meniru query evidence. Filter gudang dan mode findEvidence
 * dievaluasi dari parameter yang dikirim route, sehingga tes memastikan route
 * memakai gudang sesi dan hanya mode UJI.
 */
function fakePool(state: { evidence: StoredRow[]; queries: string[]; inserted: number }) {
  const lines: Record<string, { id: string; snapshot_id: string; warehouse_id: string; mode: 'UJI' | 'ACTUAL' }> = {
    [STOCK_LINE_UJI]: { id: STOCK_LINE_UJI, snapshot_id: SNAPSHOT_ID, warehouse_id: WH_A, mode: 'UJI' },
    [STOCK_LINE_ACTUAL]: { id: STOCK_LINE_ACTUAL, snapshot_id: SNAPSHOT_ID, warehouse_id: WH_A, mode: 'ACTUAL' },
  };
  const query = async (sql: string, params: unknown[] = []) => {
    state.queries.push(sql);
    if (sql.includes('FROM evidence e')) {
      expect(sql).toContain("b.mode='UJI'");
      expect(sql).toContain('b.warehouse_id = ANY($2::uuid[])');
      const [evidenceId, warehouseIds] = params as [string, string[]];
      const rows = state.evidence.filter((row) =>
        row.id === evidenceId && row.mode === 'UJI' && warehouseIds.includes(row.warehouse_id));
      return { rowCount: rows.length, rows };
    }
    if (sql.includes('FROM idempotency_records')) return { rowCount: 0, rows: [] };
    if (sql.includes('FROM stock_lines l')) {
      const row = lines[String(params[0])];
      return { rowCount: row ? 1 : 0, rows: row ? [row] : [] };
    }
    if (sql.includes('INSERT INTO evidence')) {
      state.inserted += 1;
      const [stockLineId, fileName, mime, size, hash, key] = params as [string, string, 'image/png', number, string, string];
      return {
        rowCount: 1,
        rows: [{ id: randomUUID(), stock_line_id: stockLineId, file_name: fileName, media_type: mime,
          size_bytes: String(size), file_hash: hash, private_storage_key: key }],
      };
    }
    return { rowCount: 1, rows: [] };
  };
  return { query, connect: async () => ({ query, release: () => undefined }) } as never;
}

async function validPng(): Promise<Buffer> {
  return sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).png().toBuffer();
}

describe('Evidence UC-11: upload, metadata, dan content lewat route', () => {
  let root: string;
  let storage: PrivateEvidenceStorage;
  let sessions: Map<string, AuthSessionRecord>;
  let state: { evidence: StoredRow[]; queries: string[]; inserted: number };
  let app: express.Express;

  function tokenFor(record: AuthSessionRecord): string {
    const token = `tok-${randomUUID()}`;
    sessions.set(sha256(token), record);
    return token;
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'siris-evidence-test-'));
    storage = new PrivateEvidenceStorage(join(root, 'store'), () => undefined);
    sessions = new Map();
    state = { evidence: [], queries: [], inserted: 0 };
    const passCsrf: RequestHandler = (_req, _res, next) => next();
    app = express();
    app.use(correlationIdMiddleware);
    app.use(express.json());
    app.use(createEvidenceRouter({
      getPool: () => fakePool(state),
      storage,
      authenticate: createRequireAuth(sessionRepository(sessions), true),
      csrf: passCsrf,
    }));
    app.use(errorHandler);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function storedObjects(): Promise<string[]> {
    return readdir(join(root, 'store')).catch(() => []);
  }

  function upload(token: string, content: Buffer, contentType: string, stockLineId = STOCK_LINE_UJI) {
    return request(app).post('/evidence')
      .set('Cookie', `${SESSION_COOKIE}=${token}`)
      .set('Idempotency-Key', randomUUID())
      .field('stock_line_id', stockLineId)
      .attach('file', content, { filename: 'UJI-bukti.png', contentType });
  }

  describe('B6.4 pembatasan file unggahan', () => {
    it('PNG valid diterima 201 sebagai pembanding', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_A]));
      const response = await upload(token, await validPng(), 'image/png');
      expect(response.status, JSON.stringify(response.body)).toBe(201);
      expect(response.body.data).toMatchObject({ stock_line_id: STOCK_LINE_UJI, media_type: 'image/png' });
      expect(response.body.data).not.toHaveProperty('private_storage_key');
      expect(await storedObjects()).toHaveLength(1);
    });

    it('isi tanpa signature yang dikenal ditolak 422 INVALID_FILE, bukan 500, tanpa sisa file', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_A]));
      const response = await upload(token, Buffer.from('bukan gambar sama sekali'), 'image/png');
      expect(response.status, JSON.stringify(response.body)).toBe(422);
      expect(response.body.error.code).toBe('INVALID_FILE');
      expect(state.inserted).toBe(0);
      expect(await storedObjects()).toHaveLength(0);
    });

    it('signature PDF yang dideklarasikan sebagai image/png ditolak 422 INVALID_FILE', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_A]));
      const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 0x20)]);
      const response = await upload(token, pdf, 'image/png');
      expect(response.status, JSON.stringify(response.body)).toBe(422);
      expect(response.body.error.code).toBe('INVALID_FILE');
      expect(await storedObjects()).toHaveLength(0);
    });

    it('signature PNG dengan struktur terpotong ditolak 422 INVALID_FILE', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_A]));
      const truncated = (await validPng()).subarray(0, 16);
      const response = await upload(token, truncated, 'image/png');
      expect(response.status, JSON.stringify(response.body)).toBe(422);
      expect(response.body.error.code).toBe('INVALID_FILE');
      expect(await storedObjects()).toHaveLength(0);
    });

    it('tipe MIME di luar PDF/JPEG/PNG tetap ditolak 422 INVALID_FILE', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_A]));
      const response = await upload(token, Buffer.from('teks'), 'text/plain');
      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe('INVALID_FILE');
    });

    it('berkas melebihi 5 MiB ditolak 413 UPLOAD_LIMIT_EXCEEDED tanpa disimpan', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_A]));
      const oversized = Buffer.concat([await validPng(), Buffer.alloc(MAX_BYTES)]);
      const response = await upload(token, oversized, 'image/png');
      expect(response.status, JSON.stringify(response.body)).toBe(413);
      expect(response.body.error.code).toBe('UPLOAD_LIMIT_EXCEEDED');
      expect(state.inserted).toBe(0);
      expect(await storedObjects()).toHaveLength(0);
    });
  });

  describe('B6.3 izin metadata dan content evidence', () => {
    let evidenceId: string;
    let evidenceActualId: string;
    let content: Buffer;

    beforeEach(async () => {
      content = await validPng();
      const saved = await storage.write((async function* () { yield content; })());
      evidenceId = randomUUID();
      evidenceActualId = randomUUID();
      const base = {
        stock_line_id: STOCK_LINE_UJI, file_name: 'UJI-bukti.png', media_type: 'image/png' as const,
        size_bytes: String(saved.size), file_hash: saved.sha256, private_storage_key: saved.key, warehouse_id: WH_A,
      };
      state.evidence.push({ ...base, id: evidenceId, mode: 'UJI' });
      state.evidence.push({ ...base, id: evidenceActualId, mode: 'ACTUAL' });
    });

    const paths = (id: string) => [`/evidence/${id}`, `/evidence/${id}/content`];

    it('pemilik scope WAREHOUSE membaca metadata aman dan content privat', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_A]));
      const meta = await request(app).get(`/evidence/${evidenceId}`).set('Cookie', `${SESSION_COOKIE}=${token}`);
      expect(meta.status).toBe(200);
      expect(meta.body.data).toEqual({
        evidence_id: evidenceId, stock_line_id: STOCK_LINE_UJI, file_name: 'UJI-bukti.png',
        size_bytes: content.byteLength, media_type: 'image/png',
      });
      const file = await request(app).get(`/evidence/${evidenceId}/content`).set('Cookie', `${SESSION_COOKIE}=${token}`);
      expect(file.status).toBe(200);
      expect(file.headers['cache-control']).toBe('private, no-store');
      expect(file.headers['content-disposition']).toMatch(/^attachment;/);
      expect(Buffer.compare(file.body as Buffer, content)).toBe(0);
    });

    it.each(['MANAGEMENT', 'PURCHASING', 'PRODUCTION'] as const)(
      '%s ditolak 403 pada metadata dan content tanpa data evidence',
      async (role) => {
        const token = tokenFor(session(role, [WH_A]));
        for (const path of paths(evidenceId)) {
          const response = await request(app).get(path).set('Cookie', `${SESSION_COOKIE}=${token}`);
          expect(response.status, path).toBe(403);
          expect(response.body.error.code).toBe('FORBIDDEN');
          expect(JSON.stringify(response.body)).not.toContain(evidenceId);
        }
      },
    );

    it('WAREHOUSE gudang lain mendapat 404 tanpa kebocoran keberadaan evidence', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_B]));
      for (const path of paths(evidenceId)) {
        const response = await request(app).get(path).set('Cookie', `${SESSION_COOKIE}=${token}`);
        expect(response.status, path).toBe(404);
        expect(response.body.error.code).toBe('NOT_FOUND');
      }
    });

    it('evidence pada batch mode ACTUAL tidak tersedia (404) walau gudang sesuai', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_A]));
      for (const path of paths(evidenceActualId)) {
        const response = await request(app).get(path).set('Cookie', `${SESSION_COOKIE}=${token}`);
        expect(response.status, path).toBe(404);
      }
    });

    it('tanpa cookie sesi atau dengan token tidak dikenal ditolak 401', async () => {
      for (const path of paths(evidenceId)) {
        const anonymous = await request(app).get(path);
        expect(anonymous.status, path).toBe(401);
        expect(anonymous.body.error.code).toBe('UNAUTHORIZED');
        const unknown = await request(app).get(path).set('Cookie', `${SESSION_COOKIE}=tok-tidak-dikenal`);
        expect(unknown.status, path).toBe(401);
      }
      expect(state.queries.some((sql) => sql.includes('FROM evidence e'))).toBe(false);
    });

    it('ID evidence yang bukan UUID ditolak 400 sebelum query', async () => {
      const token = tokenFor(session('WAREHOUSE', [WH_A]));
      const response = await request(app).get('/evidence/bukan-uuid').set('Cookie', `${SESSION_COOKIE}=${token}`);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_EVIDENCE_ID');
    });
  });
});
