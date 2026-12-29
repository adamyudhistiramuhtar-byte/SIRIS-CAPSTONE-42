import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const app = createApp();
const fixtureUrl = new URL('../../database/fixtures/uji/expected.proposed-0.1.json', import.meta.url);

interface AuthenticatedClient { cookie: string; csrf: string; warehouseIds: string[]; role: string; }

async function login(username: string, password: string): Promise<AuthenticatedClient> {
  const response = await request(app).post('/api/v1/auth/login')
    .set('Origin', env.ALLOWED_ORIGIN)
    .send({ username, password });
  expect(response.status).toBe(200);
  const cookies = response.headers['set-cookie'] as unknown as string[];
  const cookie = cookies.map((item) => item.split(';')[0]).join('; ');
  const csrf = cookie.match(/(?:^|;\s*)siris_csrf=([^;]+)/)?.[1];
  expect(csrf).toBeTruthy();
  return {
    cookie,
    csrf: decodeURIComponent(csrf ?? ''),
    warehouseIds: (response.body.data?.actor?.warehouses ?? []).map((warehouse: { id: string }) => warehouse.id),
    role: response.body.data?.actor?.role as string,
  };
}

function csrfHeaders(client: AuthenticatedClient) {
  return { Cookie: client.cookie, 'X-CSRF-Token': client.csrf, Origin: env.ALLOWED_ORIGIN };
}

describe.skipIf(!enabled)('UC-01 PostgreSQL staging dan persisted preview', () => {
  afterAll(async () => closeDbPool());

  it('mengunggah fixture UJI, menyimpan staging, memvalidasi, membaca ulang preview dan menolak scope lain', async () => {
    const names = ['PURCHASING', 'WAREHOUSE', 'PRODUCTION', 'MANAGEMENT'] as const;
    const credentials = names.map((role) => ({
      username: process.env[`SIRIS_UJI_${role}_USERNAME`] ?? '',
      password: process.env[`SIRIS_UJI_${role}_PASSWORD`] ?? '',
    }));
    expect(credentials.every(({ username, password }) => username.length > 0 && password.length > 0)).toBe(true);
    const [purchasing, warehouse, _production, management] = await Promise.all(
      credentials.map(({ username, password }) => login(username, password)),
    );
    expect([purchasing.role, warehouse.role, _production.role, management.role]).toEqual(names);
    const bytes = await readFile(fileURLToPath(fixtureUrl));
    const fixture = JSON.parse(bytes.toString('utf8')) as { metadata: Record<string, unknown> };
    expect(purchasing.warehouseIds.length).toBeGreaterThan(0);
    const sharedWarehouseId = purchasing.warehouseIds.find((id) => warehouse.warehouseIds.includes(id));
    expect(sharedWarehouseId, 'purchasing dan warehouse harus berbagi satu gudang UJI').toBeTruthy();
    const requestMetadata = { ...fixture.metadata, warehouse_id: sharedWarehouseId };
    let batchId: string | undefined;

    try {
      const withoutCsrf = await request(app).post('/api/v1/imports')
        .set('Cookie', purchasing.cookie).set('Origin', env.ALLOWED_ORIGIN)
        .field('metadata', JSON.stringify(requestMetadata))
        .attach('file', bytes, 'expected.proposed-0.1.json');
      expect(withoutCsrf.status).toBe(403);

      const wrongOrigin = await request(app).post('/api/v1/imports')
        .set('Cookie', purchasing.cookie).set('X-CSRF-Token', purchasing.csrf)
        .set('Origin', 'https://origin-not-allowed.invalid')
        .field('metadata', JSON.stringify(requestMetadata))
        .attach('file', bytes, 'expected.proposed-0.1.json');
      expect(wrongOrigin.status).toBe(403);

      const forbiddenRole = await request(app).post('/api/v1/imports')
        .set(csrfHeaders(warehouse))
        .field('metadata', JSON.stringify(requestMetadata))
        .attach('file', bytes, 'expected.proposed-0.1.json');
      expect(forbiddenRole.status, JSON.stringify(forbiddenRole.body)).toBe(403);
      const productionDenied = await request(app).post('/api/v1/imports')
        .set(csrfHeaders(_production))
        .field('metadata', JSON.stringify(requestMetadata))
        .attach('file', bytes, 'expected.proposed-0.1.json');
      expect(productionDenied.status).toBe(403);

      const wrongWarehouseMetadata = {
        ...requestMetadata,
        warehouse_id: '00000000-0000-4000-8000-000000000099',
      };
      const wrongWarehouse = await request(app).post('/api/v1/imports')
        .set(csrfHeaders(purchasing))
        .field('metadata', JSON.stringify(wrongWarehouseMetadata))
        .attach('file', bytes, 'expected.proposed-0.1.json');
      expect(wrongWarehouse.status).toBe(403);
      const stagingDenialAudit = await getDbPool().query(
        "SELECT reason_code, batch_id FROM audit_events WHERE action='import.stage' AND outcome='DENIED' ORDER BY created_at DESC LIMIT 1",
      );
      expect(stagingDenialAudit.rows[0]).toMatchObject({ reason_code: 'ACCESS_DENIED', batch_id: null });

      const staged = await request(app).post('/api/v1/imports')
        .set(csrfHeaders(purchasing))
        .field('metadata', JSON.stringify(requestMetadata))
        .attach('file', bytes, 'expected.proposed-0.1.json');
      expect(staged.status).toBe(201);
      expect(staged.body.data).toMatchObject({
        kind: 'EXPECTED', mode: 'UJI', status: 'STAGED', row_count: 2,
        contract_version: 'proposed-0.1', source_adapter_version: 'uji-fixture/proposed-0.1',
      });
      batchId = staged.body.data.batch_id as string;
      const warehouseAudit = await request(app).get(`/api/v1/audit/events?warehouse_id=${requestMetadata.warehouse_id}&batch_id=${batchId}&outcome=SUCCESS&correlation_id=${staged.body.data.correlation_id}`)
        .set('Cookie', warehouse.cookie);
      expect(warehouseAudit.status).toBe(200);
      expect(warehouseAudit.body.data.events).toEqual(expect.arrayContaining([
        expect.objectContaining({ action: 'import.stage', outcome: 'SUCCESS', batch_id: batchId }),
      ]));
      const purchasingAudit = await request(app).get(`/api/v1/audit/events?warehouse_id=${sharedWarehouseId}&correlation_id=${staged.body.data.correlation_id}`)
        .set('Cookie', purchasing.cookie);
      expect(purchasingAudit.status).toBe(200);
      expect(purchasingAudit.body.data.events).toEqual(warehouseAudit.body.data.events);

      const persisted = await getDbPool().query(
        `SELECT b.id, b.created_by, b.warehouse_id, b.source_hash, b.row_count,
                count(r.id)::int AS persisted_rows
         FROM import_batches b JOIN staging_rows r ON r.batch_id=b.id
         WHERE b.id=$1 GROUP BY b.id`, [batchId],
      );
      expect(persisted.rows[0]).toMatchObject({ row_count: 2, persisted_rows: 2 });
      const stagedAudit = await getDbPool().query(
        `SELECT action, outcome, context_safe->>'kind' AS kind
         FROM audit_events WHERE batch_id=$1 ORDER BY created_at`, [batchId],
      );
      expect(stagedAudit.rows).toContainEqual({ action: 'import.stage', outcome: 'SUCCESS', kind: 'EXPECTED' });
      const importHistory = await request(app).get(`/api/v1/imports?kind=EXPECTED&warehouse_id=${requestMetadata.warehouse_id}&limit=20`)
        .set('Cookie', purchasing.cookie);
      expect(importHistory.status).toBe(200);
      expect(importHistory.body.data.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ batch_id: batchId, kind: 'EXPECTED', row_count: 2, status: 'STAGED' }),
      ]));
      await expect(getDbPool().query(
        "UPDATE audit_events SET outcome='FAILURE' WHERE batch_id=$1", [batchId],
      )).rejects.toThrow('audit_events is append-only');

      const sourceScope = await getDbPool().query(
        'SELECT source_metadata->>\'warehouse_id\' AS source_warehouse_id, warehouse_id::text AS target_warehouse_id FROM import_batches WHERE id=$1',
        [batchId],
      );
      expect(sourceScope.rows[0]).toMatchObject({
        source_warehouse_id: fixture.metadata.warehouse_id,
        target_warehouse_id: requestMetadata.warehouse_id,
      });

      const validation = await request(app).post(`/api/v1/imports/${batchId}/validation`)
        .set(csrfHeaders(purchasing)).send({});
      expect(validation.status, JSON.stringify(validation.body)).toBe(200);
      expect(validation.body.data).toMatchObject({
        batch_id: batchId, kind: 'EXPECTED', status: 'VALID', state: 'PREVIEW_READY', row_count: 2,
        commit_enabled: true, reference_revision: null, reference_revision_status: 'SOURCE REQUIRED', audit_event_status: 'RECORDED',
      });
      expect(validation.body.data.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      const fingerprint = validation.body.data.fingerprint as string;
      const validatedBatch = await getDbPool().query('SELECT status FROM import_batches WHERE id=$1', [batchId]);
      expect(validatedBatch.rows[0]?.status).toBe('VALIDATED');

      const readBack = await request(app).get(`/api/v1/imports/${batchId}/preview`)
        .set('Cookie', purchasing.cookie);
      expect(readBack.status).toBe(200);
      expect(readBack.body.data).toMatchObject({
        batch_id: batchId,
        fingerprint: validation.body.data.fingerprint,
        normalized_rows: validation.body.data.normalized_rows,
        issues: validation.body.data.issues,
        commit_enabled: true,
      });
      const validatedAudit = await getDbPool().query(
        `SELECT action, outcome, context_safe->>'error_count' AS error_count
         FROM audit_events WHERE batch_id=$1 ORDER BY created_at`, [batchId],
      );
      expect(validatedAudit.rows.map((row) => row.action)).toContain('import.validate');
      const firstAuditPage = await request(app).get(`/api/v1/audit/events?warehouse_id=${requestMetadata.warehouse_id}&batch_id=${batchId}&limit=1`)
        .set('Cookie', warehouse.cookie);
      expect(firstAuditPage.status).toBe(200);
      expect(firstAuditPage.body.data).toMatchObject({ has_more: true, next_offset: 1 });
      const secondAuditPage = await request(app).get(`/api/v1/audit/events?warehouse_id=${requestMetadata.warehouse_id}&batch_id=${batchId}&limit=1&offset=1`)
        .set('Cookie', warehouse.cookie);
      expect(secondAuditPage.status).toBe(200);
      expect(secondAuditPage.body.data.events).toHaveLength(1);

      await expect(getDbPool().query(
        `UPDATE staging_rows SET normalized_payload=jsonb_set(normalized_payload,'{expected_quantity}','"11.000000"')
         WHERE batch_id=$1 AND row_number=1`, [batchId],
      )).rejects.toMatchObject({ code: '55000' });
      const unchanged = await request(app).get(`/api/v1/imports/${batchId}/preview`).set('Cookie', purchasing.cookie);
      expect(unchanged.status).toBe(200);
      expect(unchanged.body.data.fingerprint).toBe(validation.body.data.fingerprint);

      const refreshed = await request(app).post(`/api/v1/imports/${batchId}/validation`)
        .set(csrfHeaders(purchasing)).send({});
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.data.fingerprint).not.toBe(validation.body.data.fingerprint);

      const revisions = await getDbPool().query(
        'SELECT fingerprint FROM import_preview_revisions WHERE batch_id=$1 ORDER BY created_at', [batchId],
      );
      expect(revisions.rows.map((row) => row.fingerprint)).toEqual([
        validation.body.data.fingerprint, refreshed.body.data.fingerprint,
      ]);
      // Both preview revisions retain their own issue projection.
      const retainedIssues = await getDbPool().query(
        `SELECT issue_payload->>'preview_revision_id' AS revision_id,count(*)::int AS total
         FROM validation_issues WHERE batch_id=$1 GROUP BY issue_payload->>'preview_revision_id'`, [batchId],
      );
      expect(retainedIssues.rows).toEqual(expect.arrayContaining([
        {revision_id:validation.body.data.preview_revision_id,total:validation.body.data.issues.length},
        {revision_id:refreshed.body.data.preview_revision_id,total:refreshed.body.data.issues.length},
      ]));
      expect(retainedIssues.rows).toHaveLength(2);
      const validateAuditCount = await getDbPool().query(
        "SELECT count(*)::int AS total FROM audit_events WHERE batch_id=$1 AND action='import.validate'", [batchId],
      );
      expect(validateAuditCount.rows[0]?.total).toBe(2);

      // PMD-01: preview INVALID tidak boleh tampil sebagai PREVIEW_READY pada riwayat.
      await getDbPool().query("UPDATE import_batches SET preview_state='INVALID' WHERE id=$1", [batchId]);
      const invalidHistory = await request(app).get(`/api/v1/imports?kind=EXPECTED&warehouse_id=${requestMetadata.warehouse_id}&limit=20`)
        .set('Cookie', purchasing.cookie);
      expect(invalidHistory.status).toBe(200);
      expect(invalidHistory.body.data.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ batch_id: batchId, status: 'INVALID' }),
      ]));
      await getDbPool().query("UPDATE import_batches SET preview_state='VALID' WHERE id=$1", [batchId]);

      // PMD-05: ACTUAL ditolak pada validate, preview, dan cancel dengan MODE_NOT_ENABLED.
      await expect(getDbPool().query("UPDATE import_batches SET mode='ACTUAL' WHERE id=$1", [batchId]))
        .rejects.toMatchObject({ code: '55000' });
      const { rows: [actual] } = await getDbPool().query<{ id: string }>(
        `INSERT INTO import_batches(warehouse_id,kind,mode,status,file_name,file_size_bytes,row_count,created_by)
         SELECT warehouse_id,kind,'ACTUAL','STAGED','scope-check.csv',1,0,created_by
         FROM import_batches WHERE id=$1 RETURNING id::text`, [batchId],
      );
      const actualPreview = await request(app).get(`/api/v1/imports/${actual.id}/preview`)
        .set('Cookie', purchasing.cookie);
      expect(actualPreview.status).toBe(422);
      expect(actualPreview.body.error.code).toBe('MODE_NOT_ENABLED');
      const actualValidation = await request(app).post(`/api/v1/imports/${actual.id}/validation`)
        .set(csrfHeaders(purchasing)).send({});
      expect(actualValidation.status).toBe(422);
      expect(actualValidation.body.error.code).toBe('MODE_NOT_ENABLED');
      const actualCancellation = await request(app).post(`/api/v1/imports/${actual.id}/cancellation`)
        .set(csrfHeaders(purchasing)).send({ reason: 'uji mode guard' });
      expect(actualCancellation.status).toBe(422);
      expect(actualCancellation.body.error.code).toBe('MODE_NOT_ENABLED');
      const hiddenActual = await request(app).get(`/api/v1/imports/${actual.id}/preview`).set('Cookie', warehouse.cookie);
      expect(hiddenActual.status).toBe(404);
      const actualAuditLinks = await getDbPool().query('SELECT 1 FROM audit_events WHERE batch_id=$1', [actual.id]);
      expect(actualAuditLinks.rowCount).toBe(0);

      const wrongOwner = await request(app).get(`/api/v1/imports/${batchId}/preview`)
        .set('Cookie', management.cookie);
      expect(wrongOwner.status).toBe(404);
      const wrongOwnerValidation = await request(app).post(`/api/v1/imports/${batchId}/validation`)
        .set(csrfHeaders(management)).send({});
      expect(wrongOwnerValidation.status).toBe(404);
      const validationDenialAudit = await getDbPool().query(
        "SELECT reason_code, batch_id FROM audit_events WHERE action='import.validate' AND outcome='DENIED' ORDER BY created_at DESC LIMIT 1",
      );
      expect(validationDenialAudit.rows[0]).toMatchObject({ reason_code: 'ACCESS_DENIED', batch_id: null });

      const invalidSession = await request(app).get(`/api/v1/imports/${batchId}/preview`)
        .set('Cookie', 'siris_session=invalid-token');
      expect(invalidSession.status).toBe(401);

      const missingPreview = await request(app).get('/api/v1/imports/00000000-0000-4000-8000-000000000099/preview')
        .set('Cookie', purchasing.cookie);
      expect(missingPreview.status).toBe(404);

      const expiry = await getDbPool().query(
        "UPDATE import_batches SET preview_expires_at=CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE id=$1", [batchId],
      );
      expect(expiry.rowCount).toBe(1);
      const expired = await request(app).get(`/api/v1/imports/${batchId}/preview`)
        .set('Cookie', purchasing.cookie);
      expect(expired.status).toBe(410);

      const commitWithoutKey = await request(app).post(`/api/v1/imports/${batchId}/commit`)
        .set(csrfHeaders(purchasing)).send({ preview_fingerprint: fingerprint });
      expect(commitWithoutKey.status).toBe(400);
      expect(commitWithoutKey.body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');
      const commitWrongOwner = await request(app).post(`/api/v1/imports/${batchId}/commit`)
        .set(csrfHeaders(management))
        .set('Idempotency-Key', randomUUID())
        .send({ preview_fingerprint: fingerprint });
      expect(commitWrongOwner.status).toBe(404);
      const commitExpired = await request(app).post(`/api/v1/imports/${batchId}/commit`)
        .set(csrfHeaders(purchasing))
        .set('Idempotency-Key', randomUUID())
        .send({ preview_fingerprint: fingerprint });
      expect(commitExpired.status).toBe(410);
      expect(commitExpired.body.error.code).toBe('PREVIEW_EXPIRED');

      const cancellationReason = 'Dibatalkan oleh pengguna melalui layar impor UJI.';
      const wrongOwnerCancel = await request(app).post(`/api/v1/imports/${batchId}/cancellation`)
        .set(csrfHeaders(management)).send({ reason: cancellationReason });
      expect(wrongOwnerCancel.status).toBe(404);
      expect(wrongOwnerCancel.body.error.code).toBe('NOT_FOUND');
      const denialAudit = await getDbPool().query(
        "SELECT action, outcome, batch_id FROM audit_events WHERE action='import.cancel' AND outcome='DENIED'",
      );
      expect(denialAudit.rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ action: 'import.cancel', outcome: 'DENIED', batch_id: null }),
      ]));

      const cancelled = await request(app).post(`/api/v1/imports/${batchId}/cancellation`)
        .set(csrfHeaders(purchasing)).send({ reason: cancellationReason });
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
      expect(cancelled.body.data).toEqual({ batch_id: batchId, state: 'CANCELLED' });
      const cancelledAgain = await request(app).post(`/api/v1/imports/${batchId}/cancellation`)
        .set(csrfHeaders(purchasing)).send({ reason: cancellationReason });
      expect(cancelledAgain.status).toBe(200);
      const cancelledAudit = await getDbPool().query(
        `SELECT action, outcome, count(*) FILTER (WHERE action='import.cancel')::int AS cancellations
         FROM audit_events WHERE batch_id=$1 GROUP BY action, outcome ORDER BY action`, [batchId],
      );
      expect(cancelledAudit.rows).toContainEqual({ action: 'import.cancel', outcome: 'CANCELLED', cancellations: 1 });
      const cancellationAudits = await getDbPool().query(
        `SELECT reason_code, context_safe::text AS context, context_safe ? 'reason' AS has_reason
         FROM audit_events WHERE batch_id=$1 AND action='import.cancel' AND outcome='CANCELLED'`, [batchId],
      );
      expect(cancellationAudits.rows[0]).toMatchObject({ reason_code: 'USER_CANCELLED', has_reason: false });
      expect(String(cancellationAudits.rows[0]?.context)).not.toContain(cancellationReason);
      const deniedCancelAudit = await getDbPool().query(
        "SELECT reason_code FROM audit_events WHERE action='import.cancel' AND outcome='DENIED' ORDER BY created_at DESC LIMIT 1",
      );
      expect(deniedCancelAudit.rows[0]?.reason_code).toBe('ACCESS_DENIED');
      const filteredAudit = await request(app).get(`/api/v1/audit/events?warehouse_id=${requestMetadata.warehouse_id}&batch_id=${batchId}&reason_code=USER_CANCELLED`)
        .set('Cookie', warehouse.cookie);
      expect(filteredAudit.status).toBe(200);
      expect(filteredAudit.body.data.events).toEqual(expect.arrayContaining([
        expect.objectContaining({ action: 'import.cancel', outcome: 'CANCELLED', reason_code: 'USER_CANCELLED' }),
      ]));
      const cancelledPreview = await request(app).get(`/api/v1/imports/${batchId}/preview`)
        .set('Cookie', purchasing.cookie);
      expect(cancelledPreview.status).toBe(404);
    } finally {
      // The test database is disposable. Retain the batch and both immutable revisions.
      if (batchId) {
        const retained = await getDbPool().query('SELECT 1 FROM import_batches WHERE id=$1', [batchId]);
        expect(retained.rowCount).toBe(1);
      }
    }
  });

  it('menegakkan idempotency replay, konflik payload, audit, dan TTL kedaluwarsa', async () => {
    const purchasing = await login(
      process.env.SIRIS_UJI_PURCHASING_USERNAME ?? '',
      process.env.SIRIS_UJI_PURCHASING_PASSWORD ?? '',
    );
    const bytes = await readFile(fileURLToPath(fixtureUrl));
    const fixture = JSON.parse(bytes.toString('utf8')) as { metadata: Record<string, unknown> };
    const metadata = { ...fixture.metadata, warehouse_id: purchasing.warehouseIds[0] };
    const idempotencyKey = randomUUID();
    const batchIds: string[] = [];
    const stage = (payload: Buffer) => request(app).post('/api/v1/imports')
      .set(csrfHeaders(purchasing))
      .set('Idempotency-Key', idempotencyKey)
      .field('metadata', JSON.stringify(metadata))
      .attach('file', payload, 'expected.proposed-0.1.json');
    try {
      const first = await stage(bytes);
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      batchIds.push(first.body.data.batch_id as string);

      const replay = await stage(bytes);
      expect(replay.status).toBe(200);
      expect(replay.body.data).toMatchObject({
        batch_id: first.body.data.batch_id,
        status: 'STAGED',
        replayed: true,
      });

      await getDbPool().query(
        "UPDATE import_batches SET status='VALIDATED', preview_state='INVALID' WHERE id=$1",
        [first.body.data.batch_id],
      );
      const invalidReplay = await stage(bytes);
      expect(invalidReplay.status).toBe(200);
      expect(invalidReplay.body.data.status).toBe('INVALID');

      const differentPayload = Buffer.concat([bytes, Buffer.from(' ')]);
      const conflict = await stage(differentPayload);
      expect(conflict.status).toBe(409);
      expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
      const conflictAudit = await getDbPool().query(
        "SELECT reason_code FROM audit_events WHERE action='import.stage' AND outcome='FAILURE' AND batch_id=$1 ORDER BY created_at DESC LIMIT 1",
        [first.body.data.batch_id],
      );
      expect(conflictAudit.rows[0]?.reason_code).toBe('IDEMPOTENCY_CONFLICT');

      await getDbPool().query(
        "UPDATE idempotency_records SET expires_at=CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE idempotency_key=$1",
        [idempotencyKey],
      );
      const afterExpiry = await stage(bytes);
      expect(afterExpiry.status).toBe(201);
      expect(afterExpiry.body.data.batch_id).not.toBe(first.body.data.batch_id);
      batchIds.push(afterExpiry.body.data.batch_id as string);
    } finally {
      if (batchIds.length) {
        await getDbPool().query('DELETE FROM import_batches WHERE id = ANY($1::uuid[])', [batchIds]);
      }
      await getDbPool().query('DELETE FROM idempotency_records WHERE idempotency_key=$1', [idempotencyKey]);
    }
  });
});
