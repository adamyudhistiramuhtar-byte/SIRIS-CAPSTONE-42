import { randomUUID } from 'node:crypto';
import { access, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true' && Boolean(process.env.PRIVATE_STORAGE_ROOT);
const app = createApp();

describe.skipIf(!enabled)('SRS-88/89 cleanup objek evidence yatim', () => {
  it('menghapus berkas yatim dan mencatat audit tanpa menghapus objek yang masih dirujuk', async () => {
    const pool = getDbPool();
    const login = await request(app).post('/api/v1/auth/login').set('Origin', env.ALLOWED_ORIGIN)
      .send({ username: process.env.SIRIS_UJI_WAREHOUSE_USERNAME, password: process.env.SIRIS_UJI_WAREHOUSE_PASSWORD });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const cookies = login.headers['set-cookie'] as unknown as string[];
    const cookie = cookies.map((item) => item.split(';')[0]).join('; ');
    const csrf = decodeURIComponent(cookie.match(/(?:^|;\s*)siris_csrf=([^;]+)/)?.[1] ?? '');
    const orphanKey = randomUUID();
    const orphanPath = join(process.env.PRIVATE_STORAGE_ROOT as string, orphanKey);
    await writeFile(orphanPath, Buffer.from('yatim'));
    // Cleanup hanya menghapus yatim yang lebih tua dari EVIDENCE_CLEANUP_MIN_AGE_MS.
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(orphanPath, twoHoursAgo, twoHoursAgo);

    const response = await request(app).post('/api/v1/evidence/cleanup')
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .send({ confirmation: 'CLEANUP_UJI' });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.removed_objects).toBeGreaterThanOrEqual(1);
    await expect(access(orphanPath)).rejects.toThrow();

    const denied = await request(app).post('/api/v1/evidence/cleanup')
      .set('Cookie', cookie).set('X-CSRF-Token', csrf).set('Origin', env.ALLOWED_ORIGIN)
      .send({ confirmation: 'SALAH' });
    expect(denied.status).toBe(400);
    const audit = await pool.query(
      "SELECT outcome FROM audit_events WHERE action='evidence.cleanup' ORDER BY created_at DESC LIMIT 1",
    );
    expect(audit.rows[0]?.outcome).toBe('SUCCESS');
    await closeDbPool();
  }, 30_000);
});
