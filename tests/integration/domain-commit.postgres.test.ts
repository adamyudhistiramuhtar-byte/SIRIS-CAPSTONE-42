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
const fixtureRoot = new URL('../../database/fixtures/uji/', import.meta.url);

interface AuthClient { cookie: string; csrf: string; actorId: string; role: string; warehouseIds: string[]; }

async function loginWith(username: string, password: string): Promise<AuthClient> {
  const response = await request(app).post('/api/v1/auth/login')
    .set('Origin', env.ALLOWED_ORIGIN)
    .send({ username, password });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const cookies = response.headers['set-cookie'] as unknown as string[];
  const cookie = cookies.map((item) => item.split(';')[0]).join('; ');
  const csrf = cookie.match(/(?:^|;\s*)siris_csrf=([^;]+)/)?.[1];
  expect(csrf).toBeTruthy();
  return {
    cookie,
    csrf: decodeURIComponent(csrf ?? ''),
    actorId: response.body.data.actor.account_id as string,
    role: response.body.data.actor.role as string,
    warehouseIds: (response.body.data.actor.warehouses ?? []).map((warehouse: { id: string }) => warehouse.id),
  };
}

async function login(role: 'PURCHASING' | 'WAREHOUSE' | 'PRODUCTION' | 'MANAGEMENT'): Promise<AuthClient> {
  const username = process.env[`SIRIS_UJI_${role}_USERNAME`] ?? '';
  const password = process.env[`SIRIS_UJI_${role}_PASSWORD`] ?? '';
  expect(username).not.toBe('');
  expect(password).not.toBe('');
  return loginWith(username, password);
}

function csrfHeaders(client: AuthClient) {
  return { Cookie: client.cookie, 'X-CSRF-Token': client.csrf, Origin: env.ALLOWED_ORIGIN };
}

function authHeaders(client: AuthClient) {
  return { Cookie: client.cookie };
}

interface UploadedFixture { rows: Array<{ row_number: number; normalized: Record<string, unknown>; raw?: Record<string, unknown> }>; metadata: Record<string, unknown>; }

async function readFixture(kind: 'expected' | 'commitment' | 'receiving' | 'stock' | 'count'): Promise<UploadedFixture> {
  const bytes = await readFile(fileURLToPath(new URL(`${kind}.proposed-0.1.json`, fixtureRoot)));
  return JSON.parse(bytes.toString('utf8')) as UploadedFixture;
}

async function upload(
  client: AuthClient,
  kind: 'EXPECTED' | 'COMMITMENT' | 'RECEIVING' | 'STOCK' | 'COUNT',
  warehouseId: string,
  runTag: string,
  options: { cutoffId?: string; mutateRows?: (rows: UploadedFixture['rows']) => void } = {},
): Promise<string> {
  const fixture = await readFixture(kind.toLowerCase() as 'expected');
  if (options.mutateRows) options.mutateRows(fixture.rows);
  fixture.metadata = {
    ...fixture.metadata,
    source_reference: `${String(fixture.metadata.source_reference)}-${runTag}`,
    ...(options.cutoffId ? { cutoff_id: options.cutoffId } : {}),
  };
  const metadata = { ...fixture.metadata, warehouse_id: warehouseId };
  const response = await request(app).post('/api/v1/imports')
    .set(csrfHeaders(client))
    .field('metadata', JSON.stringify(metadata))
    .attach('file', Buffer.from(JSON.stringify(fixture)), `${kind.toLowerCase()}.proposed-0.1.json`);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  expect(response.body.data.status).toBe('STAGED');
  return response.body.data.batch_id as string;
}

async function validate(client: AuthClient, batchId: string) {
  const response = await request(app).post(`/api/v1/imports/${batchId}/validation`)
    .set(csrfHeaders(client)).send({});
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const data = response.body.data as {
    status: 'VALID' | 'INVALID'; fingerprint: string; issues: Array<{ id: string; severity: string }>;
  };
  expect(data.status, JSON.stringify(response.body)).toBe('VALID');
  return data;
}

async function commit(
  client: AuthClient,
  batchId: string,
  fingerprint: string,
  issues: Array<{ id: string; severity: string }>,
  key = randomUUID(),
) {
  const response = await request(app).post(`/api/v1/imports/${batchId}/commit`)
    .set(csrfHeaders(client))
    .set('Idempotency-Key', key)
    .send({
      preview_fingerprint: fingerprint,
      acknowledged_warnings: issues.filter((issue) => issue.severity === 'WARNING').map((issue) => issue.id),
    });
  return { response, key };
}

async function uploadValidateCommit(
  client: AuthClient,
  kind: 'EXPECTED' | 'COMMITMENT' | 'RECEIVING' | 'STOCK' | 'COUNT',
  warehouseId: string,
  runTag: string,
  options: { cutoffId?: string; mutateRows?: (rows: UploadedFixture['rows']) => void } = {},
) {
  const batchId = await upload(client, kind, warehouseId, runTag, options);
  const preview = await validate(client, batchId);
  const result = await commit(client, batchId, preview.fingerprint, preview.issues);
  expect(result.response.status, JSON.stringify(result.response.body)).toBe(200);
  expect(result.response.body.data).toMatchObject({ batch_id: batchId, state: 'COMMITTED' });
  return { batchId, fingerprint: preview.fingerprint, issues: preview.issues, key: result.key, response: result.response };
}

describe.skipIf(!enabled)('SRS-19/20/22/26/29 PostgreSQL domain commit dan rekonsiliasi', () => {
  afterAll(async () => closeDbPool());

  it('E2E login > upload > validasi > commit lima writer > riwayat > rekonsiliasi, dibaca ulang dari DB', async () => {
    const runTag = `${Date.now()}-${randomUUID().slice(0, 8)}`;
    const pool = getDbPool();
    const warehouse = await pool.query<{ id: string }>(
      `INSERT INTO warehouses(code,name,description,is_active)
       VALUES($1,$2,$3,TRUE) RETURNING id::text AS id`,
      [`WHV-${runTag.slice(-8)}`, `Gudang verifikasi ${runTag}`, 'Isolasi uji integrasi G1'],
    );
    const warehouseId = warehouse.rows[0].id;
    const scopeWarehouse = await pool.query<{ id: string }>(
      `INSERT INTO warehouses(code,name,description,is_active)
       VALUES($1,$2,$3,TRUE) RETURNING id::text AS id`,
      [`WHS-${runTag.slice(-8)}`, `Gudang scope ${runTag}`, 'Isolasi uji scope G1'],
    );
    const scopeWarehouseId = scopeWarehouse.rows[0].id;
    const purchasingUsername = process.env.SIRIS_UJI_PURCHASING_USERNAME ?? '';
    const warehouseUsername = process.env.SIRIS_UJI_WAREHOUSE_USERNAME ?? '';
    await pool.query(
      `INSERT INTO user_warehouses(user_id,warehouse_id)
       SELECT id,$1 FROM users WHERE username = ANY($2::text[])`,
      [warehouseId, [purchasingUsername, warehouseUsername]],
    );
    const scopeUsername = `uji_scope_${runTag.replace(/[^a-z0-9]/gi, '').slice(-12)}`;
    const scopeUser = await pool.query<{ id: string }>(
      `INSERT INTO users(username,password_hash,full_name,role,is_active)
       SELECT $1,password_hash,$2,'PURCHASING',TRUE FROM users WHERE username=$3 RETURNING id::text AS id`,
      [scopeUsername, `Akun scope ${runTag}`, purchasingUsername],
    );
    expect(scopeUser.rows).toHaveLength(1);
    await pool.query(
      'INSERT INTO user_warehouses(user_id,warehouse_id) VALUES($1,$2)',
      [scopeUser.rows[0].id, scopeWarehouseId],
    );

    const cutoffId = randomUUID();
    await pool.query(
      `INSERT INTO cutoff_contexts(id,warehouse_id,cutoff_date,cutoff_time,mode,status)
       VALUES($1,$2,'2026-12-12','23:59:00','UJI','SIMULATED')`,
      [cutoffId, warehouseId],
    );

    const purchasing = await login('PURCHASING');
    const warehouseUser = await login('WAREHOUSE');
    const management = await login('MANAGEMENT');
    const scopeUserAuth = await loginWith(scopeUsername, process.env.SIRIS_UJI_PURCHASING_PASSWORD ?? '');
    expect(purchasing.warehouseIds).toContain(warehouseId);
    expect(warehouseUser.warehouseIds).toContain(warehouseId);
    expect(management.warehouseIds).not.toContain(warehouseId);
    expect(scopeUserAuth.warehouseIds).toContain(scopeWarehouseId);
    expect(scopeUserAuth.warehouseIds).not.toContain(warehouseId);

    const expected = await uploadValidateCommit(purchasing, 'EXPECTED', warehouseId, runTag);
    const commitment = await uploadValidateCommit(purchasing, 'COMMITMENT', warehouseId, runTag);
    const receiving = await uploadValidateCommit(warehouseUser, 'RECEIVING', warehouseId, runTag);
    const stock = await uploadValidateCommit(warehouseUser, 'STOCK', warehouseId, runTag, {
      cutoffId,
      mutateRows: (rows) => {
        rows[0].raw = { ...(rows[0].raw ?? {}), 'QTY TERSEDIA': '8' };
      },
    });
    const count = await uploadValidateCommit(warehouseUser, 'COUNT', warehouseId, runTag, { cutoffId });

    const inboundRows = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM inbound_references WHERE warehouse_id=$1 AND mode=\'UJI\'', [warehouseId],
    );
    expect(inboundRows.rows[0].count).toBe('2');
    const commitmentRows = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM commitment_events c
       JOIN inbound_references r ON r.id=c.inbound_id WHERE r.warehouse_id=$1`, [warehouseId],
    );
    expect(commitmentRows.rows[0].count).toBe('2');
    const receivingRows = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM receiving_events e
       JOIN inbound_references r ON r.id=e.inbound_id WHERE r.warehouse_id=$1`, [warehouseId],
    );
    expect(receivingRows.rows[0].count).toBe('2');
    const stockRows = await pool.query<{ snapshot_id: string; lines: string }>(
      `SELECT s.id::text AS snapshot_id, count(l.id)::text AS lines
       FROM stock_snapshots s JOIN import_batches b ON b.id=s.batch_id
       LEFT JOIN stock_lines l ON l.snapshot_id=s.id
       WHERE b.warehouse_id=$1 GROUP BY s.id`, [warehouseId],
    );
    expect(stockRows.rows).toHaveLength(1);
    expect(stockRows.rows[0].lines).toBe('2');
    const supportRows = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM stock_support_rows WHERE snapshot_id=$1',
      [stockRows.rows[0].snapshot_id],
    );
    expect(supportRows.rows[0].count).toBe('1');
    const countRows = await pool.query<{ session_id: string; lines: string }>(
      `SELECT s.id::text AS session_id, count(l.id)::text AS lines
       FROM count_sessions s JOIN import_batches b ON b.id=s.batch_id
       LEFT JOIN count_lines l ON l.session_id=s.id
       WHERE b.warehouse_id=$1 GROUP BY s.id`, [warehouseId],
    );
    expect(countRows.rows).toHaveLength(1);
    expect(countRows.rows[0].lines).toBe('2');

    const commitAudit = await pool.query<{ batch_id: string; outcome: string }>(
      `SELECT batch_id::text AS batch_id, outcome FROM audit_events
       WHERE action='import.commit' AND warehouse_id=$1 ORDER BY created_at`, [warehouseId],
    );
    expect(commitAudit.rows.map((row) => row.batch_id)).toEqual(expect.arrayContaining([
      expected.batchId, commitment.batchId, receiving.batchId, stock.batchId, count.batchId,
    ]));
    expect(commitAudit.rows.every((row) => row.outcome === 'SUCCESS')).toBe(true);

    const history = await request(app).get('/api/v1/inbound/history')
      .set(authHeaders(warehouseUser))
      .query({ warehouse_id: warehouseId, mode: 'UJI', limit: 100 });
    expect(history.status, JSON.stringify(history.body)).toBe(200);
    const eventTypes = history.body.data.items.map((item: { event_type: string }) => item.event_type);
    expect(eventTypes).toEqual(expect.arrayContaining(['INITIAL', 'CHANGE', 'RECEIVING']));
    expect(history.body.data.items.map((item: { source_ref: string }) => item.source_ref))
      .toEqual(expect.arrayContaining(['UJI-IN-001', 'UJI-IN-002']));

    const snapshots = await request(app).get('/api/v1/inventory/snapshots')
      .set(authHeaders(warehouseUser))
      .query({ warehouse_id: warehouseId, mode: 'UJI' });
    expect(snapshots.status, JSON.stringify(snapshots.body)).toBe(200);
    expect(snapshots.body.data.items).toHaveLength(1);
    expect(snapshots.body.data.items[0]).toMatchObject({
      id: stockRows.rows[0].snapshot_id,
      lines: expect.arrayContaining([expect.objectContaining({ material_code: 'UJI-MAT-01', uom: 'KG' })]),
      support_rows: [expect.objectContaining({ component: 'QTY TERSEDIA', payload: { value: '8' } })],
    });

    const stockSnapshotId = stockRows.rows[0].snapshot_id;
    const countSessionId = countRows.rows[0].session_id;
    const reconciliationKey = randomUUID();
    const reconciled = await request(app).post('/api/v1/inventory/reconciliations')
      .set(csrfHeaders(warehouseUser))
      .set('Idempotency-Key', reconciliationKey)
      .send({ stock_snapshot_id: stockSnapshotId, count_session_id: countSessionId });
    expect(reconciled.status, JSON.stringify(reconciled.body)).toBe(201);
    const runId = reconciled.body.data.run_id as string;
    expect(runId).toBeTruthy();

    const replayed = await request(app).post('/api/v1/inventory/reconciliations')
      .set(csrfHeaders(warehouseUser))
      .set('Idempotency-Key', reconciliationKey)
      .send({ stock_snapshot_id: stockSnapshotId, count_session_id: countSessionId });
    expect(replayed.status).toBe(200);
    expect(replayed.body.data).toMatchObject({ run_id: runId, replayed: true });

    const runDb = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM reconciliation_runs WHERE id=$1', [runId],
    );
    expect(runDb.rows[0].count).toBe('1');
    const lineDb = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM reconciliation_lines WHERE run_id=$1', [runId],
    );
    expect(lineDb.rows[0].count).toBe('2');

    const list = await request(app).get('/api/v1/inventory/reconciliations')
      .set(authHeaders(warehouseUser))
      .query({ warehouse_id: warehouseId, mode: 'UJI' });
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.data.items.map((item: { id: string }) => item.id)).toContain(runId);
    const detail = await request(app).get(`/api/v1/inventory/reconciliations/${runId}`)
      .set(authHeaders(warehouseUser));
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.data.lines.length).toBe(2);

    const supplierMetrics = await request(app).get('/api/v1/inbound/metrics')
      .set(authHeaders(purchasing))
      .query({ warehouse_id: warehouseId });
    expect(supplierMetrics.status, JSON.stringify(supplierMetrics.body)).toBe(200);
    expect(supplierMetrics.body.data).toMatchObject({
      source_status: 'DB_DOMAIN', data_status: 'UJI', fixture_version: 'domain-postgres-0.1',
    });
    expect(supplierMetrics.body.data.metrics.otd_r.denominator).toBeGreaterThan(0);
    expect(Array.isArray(supplierMetrics.body.data.s_fill)).toBe(true);

    const exceptions = await request(app).get('/api/v1/inbound/exceptions')
      .set(authHeaders(purchasing))
      .query({ warehouse_id: warehouseId });
    expect(exceptions.status, JSON.stringify(exceptions.body)).toBe(200);
    expect(exceptions.body.data).toMatchObject({
      data_status: 'UJI', contract_status: 'PROPOSED', warehouse_id: warehouseId,
    });
    expect(exceptions.body.data.items.length).toBeGreaterThanOrEqual(2);
    expect(exceptions.body.data.summary.total).toBe(exceptions.body.data.items.length);
    expect(exceptions.body.data.summary).toHaveProperty('delivery_delay');
    expect(exceptions.body.data.summary).toHaveProperty('quantity_mismatch');
    expect(exceptions.body.data.summary).toHaveProperty('open_overdue');

    const inventoryMetrics = await request(app).get('/api/v1/inventory/metrics')
      .set(authHeaders(warehouseUser))
      .query({ warehouse_id: warehouseId });
    expect(inventoryMetrics.status, JSON.stringify(inventoryMetrics.body)).toBe(200);
    expect(inventoryMetrics.body.data).toMatchObject({ source_status: 'DB_DOMAIN', data_status: 'UJI' });
    expect(inventoryMetrics.body.data.run_history).toHaveLength(1);
    expect(inventoryMetrics.body.data.run_history[0]).toMatchObject({ run_id: runId });
    expect(inventoryMetrics.body.data.cutoff_groups).toEqual([
      expect.objectContaining({ cutoff_id: cutoffId, status: 'OK', latest_run_id: runId, history_run_ids: [runId] }),
    ]);
    expect(inventoryMetrics.body.data.variance_items.length + inventoryMetrics.body.data.excluded_items.length).toBe(2);

    const scopeDenied = await request(app).get('/api/v1/inbound/history')
      .set(authHeaders(scopeUserAuth))
      .query({ warehouse_id: warehouseId, mode: 'UJI' });
    expect(scopeDenied.status).toBe(403);
    const scopeHistory = await request(app).get('/api/v1/inbound/history')
      .set(authHeaders(scopeUserAuth))
      .query({ warehouse_id: scopeWarehouseId, mode: 'UJI' });
    expect(scopeHistory.status).toBe(200);
    expect(scopeHistory.body.data.items).toEqual([]);
    const scopeCommit = await request(app).post(`/api/v1/imports/${expected.batchId}/commit`)
      .set(csrfHeaders(management))
      .set('Idempotency-Key', randomUUID())
      .send({ preview_fingerprint: expected.fingerprint });
    expect(scopeCommit.status).toBe(404);
  }, 120_000);

  it.skipIf(!process.env.PRIVATE_STORAGE_ROOT)('SRS-28 evidence privat: unggah, baca metadata, unduh, idempotensi, batas file, audit', async () => {
    const runTag = `${Date.now()}-${randomUUID().slice(0, 8)}`;
    const pool = getDbPool();
    const warehouse = await pool.query<{ id: string }>(
      `INSERT INTO warehouses(code,name,description,is_active)
       VALUES($1,$2,$3,TRUE) RETURNING id::text AS id`,
      [`WHE-${runTag.slice(-8)}`, `Gudang evidence ${runTag}`, 'Isolasi uji evidence G2'],
    );
    const warehouseId = warehouse.rows[0].id;
    const warehouseUsername = process.env.SIRIS_UJI_WAREHOUSE_USERNAME ?? '';
    await pool.query(
      `INSERT INTO user_warehouses(user_id,warehouse_id) SELECT id,$1 FROM users WHERE username=$2`,
      [warehouseId, warehouseUsername],
    );
    const warehouseClient = await login('WAREHOUSE');
    const purchasing = await login('PURCHASING');
    const cutoffId = randomUUID();
    await pool.query(
      `INSERT INTO cutoff_contexts(id,warehouse_id,cutoff_date,cutoff_time,mode,status)
       VALUES($1,$2,'2026-12-12','23:59:00','UJI','SIMULATED')`,
      [cutoffId, warehouseId],
    );
    await uploadValidateCommit(warehouseClient, 'STOCK', warehouseId, runTag, { cutoffId });
    const stockLine = await pool.query<{ id: string }>(
      `SELECT l.id::text AS id FROM stock_lines l JOIN stock_snapshots s ON s.id=l.snapshot_id
       JOIN import_batches b ON b.id=s.batch_id WHERE b.warehouse_id=$1 ORDER BY l.created_at DESC LIMIT 1`,
      [warehouseId],
    );
    const stockLineId = stockLine.rows[0].id;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    const key = randomUUID();
    const uploadEvidence = (bytes: Buffer) => request(app).post('/api/v1/evidence')
      .set(csrfHeaders(warehouseClient))
      .set('Idempotency-Key', key)
      .field('stock_line_id', stockLineId)
      .attach('file', bytes, { filename: 'UJI-bukti.png', contentType: 'image/png' });

    const created = await uploadEvidence(png);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const evidenceId = created.body.data.evidence_id as string;
    expect(created.body.data).toMatchObject({ stock_line_id: stockLineId, media_type: 'image/png', size_bytes: png.length });

    const meta = await request(app).get(`/api/v1/evidence/${evidenceId}`).set(authHeaders(warehouseClient));
    expect(meta.status).toBe(200);
    expect(meta.body.data).toMatchObject({ evidence_id: evidenceId, stock_line_id: stockLineId });

    const content = await request(app).get(`/api/v1/evidence/${evidenceId}/content`).set(authHeaders(warehouseClient));
    expect(content.status, JSON.stringify(content.body)).toBe(200);
    expect(content.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(content.body, png)).toBe(0);

    const replay = await uploadEvidence(png);
    expect(replay.status).toBe(201);
    expect(replay.body.data.evidence_id).toBe(evidenceId);

    const conflict = await uploadEvidence(Buffer.concat([png, Buffer.from([0])]));
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    const denied = await request(app).post('/api/v1/evidence')
      .set(csrfHeaders(purchasing))
      .set('Idempotency-Key', randomUUID())
      .field('stock_line_id', stockLineId)
      .attach('file', png, { filename: 'UJI-bukti.png', contentType: 'image/png' });
    expect(denied.status).toBe(403);

    const tooLarge = await request(app).post('/api/v1/evidence')
      .set(csrfHeaders(warehouseClient))
      .set('Idempotency-Key', randomUUID())
      .field('stock_line_id', stockLineId)
      .attach('file', Buffer.alloc(5_242_881, 1), { filename: 'UJI-besar.png', contentType: 'image/png' });
    expect(tooLarge.status).toBe(413);

    const stored = await pool.query<{ count: string; hash: string; size: string }>(
      'SELECT count(*)::text AS count, min(file_hash) AS hash, min(size_bytes)::text AS size FROM evidence WHERE id=$1',
      [evidenceId],
    );
    expect(stored.rows[0].count).toBe('1');
    expect(stored.rows[0]).toMatchObject({ size: String(png.length) });
    const audit = await pool.query("SELECT outcome FROM audit_events WHERE action='evidence.create' AND context_safe->>'evidence_id'=$1", [evidenceId]);
    expect(audit.rows[0]).toMatchObject({ outcome: 'SUCCESS' });
  });

  it('replay commit mengembalikan hasil sama tanpa menggandakan baris domain', async () => {
    const runTag = `${Date.now()}-${randomUUID().slice(0, 8)}`;
    const pool = getDbPool();
    const warehouse = await pool.query<{ id: string }>(
      `INSERT INTO warehouses(code,name,is_active) VALUES($1,$2,TRUE) RETURNING id::text AS id`,
      [`WHR-${runTag.slice(-8)}`, `Gudang replay ${runTag}`],
    );
    const warehouseId = warehouse.rows[0].id;
    await pool.query(
      'INSERT INTO user_warehouses(user_id,warehouse_id) SELECT id,$1 FROM users WHERE username=$2',
      [warehouseId, process.env.SIRIS_UJI_PURCHASING_USERNAME ?? ''],
    );
    const purchasing = await login('PURCHASING');
    const first = await uploadValidateCommit(purchasing, 'EXPECTED', warehouseId, runTag);
    const replay = await commit(purchasing, first.batchId, first.fingerprint, first.issues, first.key);
    expect(replay.response.status, JSON.stringify(replay.response.body)).toBe(200);
    expect(replay.response.body.data).toMatchObject({ batch_id: first.batchId, replayed: true });
    const rows = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM inbound_references WHERE warehouse_id=$1', [warehouseId],
    );
    expect(rows.rows[0].count).toBe('2');
    const records = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM idempotency_records WHERE action_type='import.commit' AND idempotency_key=$1",
      [first.key],
    );
    expect(records.rows[0].count).toBe('1');
  }, 120_000);

  it('commit gagal rollback penuh: tidak ada baris domain, batch tetap VALIDATED, reservasi idempotency hilang', async () => {
    const runTag = `${Date.now()}-${randomUUID().slice(0, 8)}`;
    const pool = getDbPool();
    const warehouse = await pool.query<{ id: string }>(
      `INSERT INTO warehouses(code,name,is_active) VALUES($1,$2,TRUE) RETURNING id::text AS id`,
      [`WHB-${runTag.slice(-8)}`, `Gudang rollback ${runTag}`],
    );
    const warehouseId = warehouse.rows[0].id;
    await pool.query(
      'INSERT INTO user_warehouses(user_id,warehouse_id) SELECT id,$1 FROM users WHERE username=$2',
      [warehouseId, process.env.SIRIS_UJI_PURCHASING_USERNAME ?? ''],
    );
    const purchasing = await login('PURCHASING');
    const first = await uploadValidateCommit(purchasing, 'EXPECTED', warehouseId, runTag);
    expect(first.response.status).toBe(200);

    const duplicateBatch = await upload(purchasing, 'EXPECTED', warehouseId, `${runTag}-dup`);
    const preview = await validate(purchasing, duplicateBatch);
    const failingKey = randomUUID();
    const failed = await commit(purchasing, duplicateBatch, preview.fingerprint, preview.issues, failingKey);
    expect(failed.response.status, JSON.stringify(failed.response.body)).toBe(409);
    expect(failed.response.body.error.code).toBe('STATE_CONFLICT');

    const domainRows = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM inbound_references WHERE warehouse_id=$1', [warehouseId],
    );
    expect(domainRows.rows[0].count).toBe('2');
    const batchState = await pool.query<{ status: string }>(
      'SELECT status FROM import_batches WHERE id=$1', [duplicateBatch],
    );
    expect(batchState.rows[0].status).toBe('VALIDATED');
    const reservation = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM idempotency_records WHERE action_type='import.commit' AND idempotency_key=$1",
      [failingKey],
    );
    expect(reservation.rows[0].count).toBe('0');
    const audit = await pool.query<{ outcome: string }>(
      `SELECT outcome FROM audit_events WHERE action='import.commit' AND batch_id=$1`, [duplicateBatch],
    );
    expect(audit.rows.map((row) => row.outcome)).toContain('FAILURE');
  }, 120_000);
});
