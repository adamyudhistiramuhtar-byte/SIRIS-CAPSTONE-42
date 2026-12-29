import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import request from 'supertest';
import { createApp } from '../../apps/api/src/app.js';
import { env } from '../../apps/api/src/config/env.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';
import { commitDomainBatch, DOMAIN_COMMIT_WRITERS } from '../../apps/api/src/modules/imports/domain-commit.js';
import { setTimeout as pause } from 'node:timers/promises';
import { withTransaction } from '../../apps/api/src/shared/db/transaction.js';
import { PostgresImportStagingRepository } from '../../apps/api/src/modules/imports/import-staging.repository.js';
import { verifyBackupRestore } from './database/backup-restore-fixture.js';

const enabled = process.env.SIRIS_RUN_PG_IMPORT_TESTS === 'true';
const app = createApp();
const fixtureRoot = new URL('../../database/fixtures/uji/', import.meta.url);
const timings = new Map<string, number[]>();

async function timed<T>(name: string, run: () => PromiseLike<T>): Promise<T> {
  const started = performance.now();
  const result = await run();
  if (process.env.SIRIS_RESTORE_DATABASE_URL) {
    const samples = timings.get(name) ?? [];
    samples.push(Number((performance.now() - started).toFixed(1)));
    timings.set(name, samples);
  }
  return result;
}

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
  options: { cutoffId?: string; inventoryBasis?: Record<string, unknown>; mutateRows?: (rows: UploadedFixture['rows']) => void } = {},
): Promise<string> {
  const fixture = await readFixture(kind.toLowerCase() as 'expected');
  if (options.mutateRows) options.mutateRows(fixture.rows);
  fixture.metadata = {
    ...fixture.metadata,
    source_reference: `${String(fixture.metadata.source_reference)}-${runTag}`,
    ...(options.cutoffId ? { cutoff_id: options.cutoffId } : {}),
    ...(options.inventoryBasis ? { inventory_basis: options.inventoryBasis } : {}),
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

async function validate(client: AuthClient, batchId: string, expectedStatus: 'VALID' | 'INVALID' = 'VALID') {
  const response = await timed('import_validation', () => request(app).post(`/api/v1/imports/${batchId}/validation`)
    .set(csrfHeaders(client)).send({}));
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const data = response.body.data as {
    status: 'VALID' | 'INVALID'; fingerprint: string; warning_set_hash: string; preview_revision_id: string;
    warning_groups: Array<{ count: number; affected_row_numbers: number[] }>;
    issues: Array<{ id: string; severity: string; code: string }>;
  };
  expect(data.status, JSON.stringify(response.body)).toBe(expectedStatus);
  return data;
}

async function commit(
  client: AuthClient,
  batchId: string,
  fingerprint: string,
  issues: Array<{ id: string; severity: string }>,
  key = randomUUID(),
) {
  const response = await timed('import_commit', () => request(app).post(`/api/v1/imports/${batchId}/commit`)
    .set(csrfHeaders(client))
    .set('Idempotency-Key', key)
    .send({
      preview_fingerprint: fingerprint,
      acknowledged_warnings: issues.filter((issue) => issue.severity === 'WARNING').map((issue) => issue.id),
    }));
  return { response, key };
}

async function uploadValidateCommit(
  client: AuthClient,
  kind: 'EXPECTED' | 'COMMITMENT' | 'RECEIVING' | 'STOCK' | 'COUNT',
  warehouseId: string,
  runTag: string,
  options: { cutoffId?: string; inventoryBasis?: Record<string, unknown>; mutateRows?: (rows: UploadedFixture['rows']) => void } = {},
) {
  const batchId = await upload(client, kind, warehouseId, runTag, options);
  const preview = await validate(client, batchId);
  const result = await commit(client, batchId, preview.fingerprint, preview.issues);
  expect(result.response.status, JSON.stringify(result.response.body)).toBe(200);
  expect(result.response.body.data).toMatchObject({ batch_id: batchId, state: 'COMMITTED' });
  return { batchId, fingerprint: preview.fingerprint, issues: preview.issues, key: result.key, response: result.response };
}

async function createImportTestWarehouse() {
  const tag = randomUUID().slice(0, 8);
  const pool = getDbPool();
  const { rows: [warehouse] } = await pool.query<{ id: string }>(
    'INSERT INTO warehouses(code,name,is_active) VALUES($1,$2,TRUE) RETURNING id::text',
    [`WHI-${tag}`, `Gudang integritas ${tag}`],
  );
  await pool.query(
    'INSERT INTO user_warehouses(user_id,warehouse_id) SELECT id,$1 FROM users WHERE username=ANY($2::text[])',
    [warehouse.id, [process.env.SIRIS_UJI_PURCHASING_USERNAME, process.env.SIRIS_UJI_WAREHOUSE_USERNAME]],
  );
  const cutoffId = randomUUID();
  await pool.query(
    `INSERT INTO cutoff_contexts(id,warehouse_id,cutoff_date,cutoff_time,mode,status)
     VALUES($1,$2,'2026-12-12','23:59:00','UJI','SIMULATED')`, [cutoffId, warehouse.id],
  );
  return { warehouseId: warehouse.id, cutoffId, tag };
}

describe.skipIf(!enabled)('SRS-19/20/22/26/29 PostgreSQL domain commit dan rekonsiliasi', () => {
  afterAll(async () => closeDbPool());

  it('menolak akses tanpa sesi pada seluruh route bisnis dan sesi privat', async () => {
    const id = randomUUID();
    const reads = [
      '/auth/session', '/imports', `/imports/${id}/preview`, `/imports/${id}/recovery`,
      '/inbound/exceptions', '/inbound/notifications', '/inbound/history', '/inbound/metrics',
      '/materials/work-orders', '/inventory/snapshots', '/inventory/count-sessions',
      '/inventory/reconciliation', '/inventory/reconciliations', `/inventory/reconciliations/${id}`,
      '/inventory/metrics', '/evidence', `/evidence/${id}`, `/evidence/${id}/content`,
      '/audit/events', `/audit/events/${id}`, '/audit/lineage',
    ];
    const writes = [
      '/auth/logout', '/imports', `/imports/${id}/validation`, `/imports/${id}/commit`,
      `/imports/${id}/recovery`, `/imports/${id}/cancellation`, '/inventory/reconciliations',
      '/evidence', '/evidence/cleanup',
    ];
    for (const [method, paths] of [['get', reads], ['post', writes]] as const) {
      const replies = await Promise.all(paths.map((path) => request(app)[method](`/api/v1${path}`)));
      for (const [index, reply] of replies.entries()) {
        expect(reply.status, `${method.toUpperCase()} ${paths[index]}`).toBe(401);
        expect(reply.body.error).toMatchObject({ code: 'UNAUTHORIZED', correlation_id: expect.any(String) });
        expect(reply.body).not.toHaveProperty('data');
      }
    }
  });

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
    const basis = { type: 'UJI_ALIGNED_ON_HAND', scenario_ref: 'e2e', population_ref: 'test-inventory',
      effective_at: '2026-12-12T12:00:00Z' };
    const stock = await uploadValidateCommit(warehouseUser, 'STOCK', warehouseId, runTag, {
      inventoryBasis: { ...basis, revision: 'stock-1' },
      cutoffId,
      mutateRows: (rows) => {
        rows[0].raw = { ...(rows[0].raw ?? {}), 'QTY TERSEDIA': '8' };
      },
    });
    const count = await uploadValidateCommit(warehouseUser, 'COUNT', warehouseId, runTag, { cutoffId,
      inventoryBasis: { ...basis, revision: 'count-1', stock_revision: 'stock-1' } });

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
    expect(supportRows.rows[0].count).toBe('0');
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
      lines: expect.arrayContaining([expect.objectContaining({ material_code: 'UJI-MAT-01', uom: 'KG', available_quantity: '8.000000' })]),
      support_rows: [],
    });

    const stockSnapshotId = stockRows.rows[0].snapshot_id;
    const countSessionId = countRows.rows[0].session_id;
    const preview = await timed('reconciliation_preview', () => request(app).get('/api/v1/inventory/reconciliation').set(authHeaders(warehouseUser))
      .query({ warehouse_id: warehouseId, stock_snapshot_id: stockSnapshotId, count_session_id: countSessionId }));
    expect(preview.body.data?.ok, JSON.stringify(preview.body)).toBe(true);
    const pairFingerprint = preview.body.data.pair_fingerprint as string;
    const reconciliationKey = randomUUID();
    const createRun = () => request(app).post('/api/v1/inventory/reconciliations')
      .set(csrfHeaders(warehouseUser))
      .set('Idempotency-Key', reconciliationKey)
      .send({ stock_snapshot_id: stockSnapshotId, count_session_id: countSessionId, pair_fingerprint: pairFingerprint });
    const concurrent = await timed('reconciliation_two_concurrent_posts', () => Promise.all([createRun(), createRun()]));
    expect(concurrent.map((response) => response.status).sort()).toEqual([200, 201]);
    const reconciled = concurrent.find((response) => response.status === 201)!;
    expect(reconciled.status, JSON.stringify(reconciled.body)).toBe(201);
    const runId = reconciled.body.data.run_id as string;
    expect(runId).toBeTruthy();

    const replayed = await request(app).post('/api/v1/inventory/reconciliations')
      .set(csrfHeaders(warehouseUser))
      .set('Idempotency-Key', reconciliationKey)
      .send({ stock_snapshot_id: stockSnapshotId, count_session_id: countSessionId, pair_fingerprint: pairFingerprint });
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
    const foreignDetail = await request(app).get(`/api/v1/inventory/reconciliations/${runId}`)
      .set(authHeaders(management));
    expect(foreignDetail.status).toBe(404);
    expect(foreignDetail.body.error.code).toBe('NOT_FOUND');

    const foreignCount = await pool.query<{ id: string }>(
      `WITH context AS (
         INSERT INTO cutoff_contexts(warehouse_id, cutoff_date, cutoff_time, mode, status)
         VALUES ($1, '2026-12-12', '23:59:00', 'UJI', 'SIMULATED') RETURNING id
       ), batch AS (
         INSERT INTO import_batches(warehouse_id, kind, mode, status, file_name, file_size_bytes, row_count, created_by, cutoff_id)
         SELECT $1, 'COUNT', 'UJI', 'STAGED', 'count-scope.csv', 1, 0, $2, id FROM context
         RETURNING id, cutoff_id
       )
       INSERT INTO count_sessions(batch_id, cutoff_id) SELECT id, cutoff_id FROM batch RETURNING id::text`,
      [scopeWarehouseId, warehouseUser.actorId],
    );
    const mixedPair = await request(app).post('/api/v1/inventory/reconciliations')
      .set(csrfHeaders(warehouseUser))
      .set('Idempotency-Key', reconciliationKey)
      .send({ stock_snapshot_id: stockSnapshotId, count_session_id: foreignCount.rows[0].id });
    expect(mixedPair.status).toBe(404);
    expect(mixedPair.body.error.code).toBe('NOT_FOUND');

    const supplierMetrics = await request(app).get('/api/v1/inbound/metrics')
      .set(authHeaders(purchasing))
      .query({ warehouse_id: warehouseId });
    expect(supplierMetrics.status, JSON.stringify(supplierMetrics.body)).toBe(200);
    expect(supplierMetrics.body.data).toMatchObject({
      source_status: 'DB_DOMAIN', data_status: 'UJI', fixture_version: 'domain-postgres-0.1',
    });
    expect(supplierMetrics.body.data).toMatchObject({
      completion_time_basis: 'UNAVAILABLE', physical_delivery_status: 'UNKNOWN',
      metrics: { otd_r: { value: null, denominator: 0, insufficient_data: true },
        otd_c: { value: null, denominator: 0, insufficient_data: true } },
    });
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
    expect(inventoryMetrics.body.data.cutoff_groups).toHaveLength(1);
    expect(inventoryMetrics.body.data.cutoff_groups[0]).toMatchObject({ latest_run_id: runId, cutoff_id: cutoffId });
    expect(inventoryMetrics.body.data.run_history).toEqual([expect.objectContaining({ run_id: runId, selected_for_metrics: true })]);
    expect(inventoryMetrics.body.data.summary).toMatchObject({
      i_cover: { value: null, unknown_population_cutoff_count: 1, insufficient_data: true },
      i_repeat: { value: null, insufficient_data: true },
    });
    expect(inventoryMetrics.body.data.variance_items.length + inventoryMetrics.body.data.excluded_items.length).toBe(2);

    const fromRun = await request(app).get('/api/v1/audit/lineage').set(authHeaders(warehouseUser))
      .query({ warehouse_id: warehouseId, run_id: runId, limit: 1 });
    expect(fromRun.status, JSON.stringify(fromRun.body)).toBe(200);
    expect(fromRun.body.data.run).toMatchObject({ run_id: runId, stock_batch_id: stock.batchId, count_batch_id: count.batchId });
    expect(fromRun.body.data.next_cursor).toEqual(expect.any(String));
    for (const batch_id of [stock.batchId, count.batchId]) {
      const trace = await request(app).get('/api/v1/audit/lineage').set(authHeaders(warehouseUser))
        .query({ warehouse_id: warehouseId, batch_id });
      expect(trace.status, JSON.stringify(trace.body)).toBe(200);
      expect(trace.body.data.runs).toContainEqual(expect.objectContaining({ run_id: runId,
        stock_batch_id: stock.batchId, count_batch_id: count.batchId }));
      expect(trace.body.data.events).toContainEqual(expect.objectContaining({ run_id: runId,
        action: 'reconciliation.create', outcome: 'SUCCESS', batch_ids: expect.arrayContaining([stock.batchId, count.batchId]) }));
      expect(trace.body.data.rows[0]).toMatchObject({ normalized: expect.any(Object), association_status: 'LINKED' });
    }

    const evidenceFixture = async () => {
      const { rows: [line] } = await pool.query<{ id: string }>(
        'SELECT id FROM stock_lines WHERE snapshot_id=$1 ORDER BY id LIMIT 1', [stockSnapshotId],
      );
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
      const key = randomUUID();
      const submit = (runtime = app) => request(runtime).post('/api/v1/evidence')
        .set(csrfHeaders(warehouseUser)).set('Idempotency-Key', key).field('stock_line_id', line.id)
        .attach('file', png, { filename: 'UJI-stock.png', contentType: 'image/png' });
      const posted = await timed('evidence_two_concurrent_uploads', () => Promise.all([submit(), submit()]));
      const ready = posted.find(({ status }) => status === 201);
      expect(ready).toBeDefined();
      for (const reply of posted) {
        if (reply.status === 409) expect(reply.body.error.code).toBe('EVIDENCE_IN_PROGRESS');
        else expect(reply.body.data.evidence_id).toBe(ready!.body.data.evidence_id);
      }
      const id = ready!.body.data.evidence_id as string;
      const scoped = await request(app).get('/api/v1/audit/lineage').set(authHeaders(warehouseUser))
        .query({ warehouse_id: warehouseId, evidence_id: id });
      expect(scoped.status).toBe(200);
      expect(scoped.body.data.evidence).toMatchObject({ evidence_id: id, stock_line_id: line.id,
        stock_batch_id: stock.batchId, status: 'READY' });
      expect((await pool.query('SELECT id FROM evidence_upload_jobs WHERE idempotency_key=$1', [key])).rowCount).toBe(1);
      return { id, png, submit };
    };
    const evidence = env.PRIVATE_STORAGE_ROOT ? await evidenceFixture() : null;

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

    // Use dedicated source rows so pagination regression tests never rewrite committed history.
    await uploadValidateCommit(purchasing, 'EXPECTED', warehouseId, `${runTag}-timing`, {
      mutateRows(rows) { rows.forEach((row, index) => { row.normalized.source_ref = `UJI-TIME-${index + 1}`; }); },
    });
    await uploadValidateCommit(purchasing, 'COMMITMENT', warehouseId, `${runTag}-timing`, {
      mutateRows(rows) {
        rows.splice(0, rows.length, ...[
          { inbound_source_ref: 'UJI-TIME-1', event_ref: 'MIDNIGHT-INITIAL', event_type: 'INITIAL',
            promised_date: '2026-12-21', event_at: '2026-12-19T17:00:00.000000Z' },
          { inbound_source_ref: 'UJI-TIME-2', event_ref: 'OLDER-INITIAL', event_type: 'INITIAL',
            promised_date: '2026-12-22', event_at: '2026-12-18T17:00:00.000000Z' },
          { inbound_source_ref: 'UJI-TIME-2', event_ref: 'NEXT-DAY-CHANGE', event_type: 'CHANGE',
            promised_date: '2026-12-23', event_at: '2026-12-20T17:00:00.000000Z' },
        ].map((normalized, index) => ({ row_number: index + 1, normalized })));
      },
    });
    await uploadValidateCommit(warehouseUser, 'RECEIVING', warehouseId, `${runTag}-timing`, {
      mutateRows(rows) {
        rows.forEach((row, index) => {
          row.normalized.inbound_source_ref = 'UJI-TIME-1';
          row.normalized.received_at = index === 0 ? '2026-12-20T16:59:59.999998Z' : '2026-12-20T16:59:59.999999Z';
        });
      },
    });
    const dayHistory = (query: Record<string, unknown>) => request(app).get('/api/v1/inbound/history')
      .set(authHeaders(warehouseUser))
      .query({ warehouse_id: warehouseId, from: '2026-12-20', to: '2026-12-20', limit: 1, ...query });
    const page1 = await dayHistory({});
    expect(page1.status).toBe(200);
    expect(page1.body.data.items[0]).toMatchObject({ event_type: 'RECEIVING', is_closing: true });
    const page2 = await dayHistory({ cursor: page1.body.data.next_cursor });
    expect(page2.status).toBe(200);
    expect(page2.body.data.items[0]).toMatchObject({ event_type: 'RECEIVING', is_closing: false });
    const page3 = await dayHistory({ cursor: page2.body.data.next_cursor });
    expect(page3.status).toBe(200);
    expect(page3.body.data.items[0]).toMatchObject({ event_type: 'INITIAL', occurred_at: '2026-12-19T17:00:00.000Z' });
    expect(page3.body.data.next_cursor).toBeNull();
    const differentFilter = await dayHistory({ to: '2026-12-21', cursor: page1.body.data.next_cursor });
    expect(differentFilter.status).toBe(400);
    expect(differentFilter.body.error.code).toBe('INVALID_CURSOR');
    const differentWarehouse = await dayHistory({ warehouse_id: scopeWarehouseId, cursor: page1.body.data.next_cursor });
    expect(differentWarehouse.status).toBe(403);
    expect(differentWarehouse.body.error.code).toBe('FORBIDDEN');

    const historicalExceptions = await request(app).get('/api/v1/inbound/exceptions')
      .set(authHeaders(warehouseUser))
      .query({ warehouse_id: warehouseId, as_of: '2026-12-19' });
    expect(historicalExceptions.status).toBe(200);
    expect(historicalExceptions.body.data.items).toContainEqual(expect.objectContaining({
      source_ref: 'UJI-TIME-1', is_final: false, promised_date: null, total_received: '0.000000',
    }));
    const currentExceptions = await request(app).get('/api/v1/inbound/exceptions')
      .set(authHeaders(warehouseUser))
      .query({ warehouse_id: warehouseId, as_of: '2026-12-20' });
    expect(currentExceptions.status).toBe(200);
    expect(currentExceptions.body.data.items).toContainEqual(expect.objectContaining({
      source_ref: 'UJI-TIME-1', is_final: true, closing_date: '2026-12-20', total_received: '9.000000',
    }));

    if (process.env.SIRIS_RESTORE_DATABASE_URL) {
      expect(evidence).not.toBeNull();
      const checkpoint = async () => {
        const runtime = createApp();
        const targets = [
          ['exception', '/inbound/exceptions', { warehouse_id: warehouseId, as_of: '2026-12-20' }],
          ['supplier_metrics', '/inbound/metrics', { warehouse_id: warehouseId, as_of: '2026-12-20' }],
          ['inventory_metrics', '/inventory/metrics', { warehouse_id: warehouseId, as_of: '2026-12-20' }],
          ['run_detail', `/inventory/reconciliations/${runId}`, {}],
          ['audit_events', '/audit/events', { warehouse_id: warehouseId, batch_id: stock.batchId, action: 'reconciliation.create', limit: 20 }],
          ['audit_lineage_page', '/audit/lineage', { warehouse_id: warehouseId, run_id: runId, limit: 1 }],
          ['inbound_history_page', '/inbound/history', { warehouse_id: warehouseId, as_of: '2026-12-20', limit: 1 }],
        ] as const;
        const states = [];
        for (const [name, path, filter] of targets) {
          const actor = name === 'supplier_metrics' ? purchasing : warehouseUser;
          const response = await timed(name, () => request(runtime).get(`/api/v1${path}`)
            .set(authHeaders(actor)).query(filter));
          expect(response.status, JSON.stringify(response.body)).toBe(200);
          const { generated_at: _clock, ...stable } = response.body.data;
          void _clock;
          if (name === 'audit_lineage_page') {
            // Every lineage read records its own access event.
            stable.events = stable.events.filter((event: { action: string }) => event.action !== 'audit.lineage.read');
          }
          states.push(stable);
        }
        const file = await request(runtime).get(`/api/v1/evidence/${evidence!.id}/content`).set(authHeaders(warehouseUser));
        expect(file.status).toBe(200);
        expect(file.body).toEqual(evidence!.png);
        return states;
      };
      await verifyBackupRestore(checkpoint, async () => {
        const replay = await evidence!.submit(createApp());
        expect(replay.status).toBe(201);
        expect(replay.body.data).toMatchObject({ evidence_id: evidence!.id, replayed: true, status: 'READY' });
        const replayRun = await createRun();
        expect(replayRun.status).toBe(200);
        expect(replayRun.body.data).toMatchObject({ run_id: runId, replayed: true });
        const replayBatch = await commit(purchasing, expected.batchId, expected.fingerprint, expected.issues, expected.key);
        expect(replayBatch.response.status).toBe(200);
        expect(replayBatch.response.body.data).toEqual({ ...expected.response.body.data, replayed: true });
      });
      const { rows: plans } = await getDbPool().query(`
        EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT id FROM audit_events
        WHERE warehouse_id=$1 AND mode='UJI' ORDER BY created_at DESC,id DESC LIMIT 20`, [warehouseId]);
      console.info(`UJI_PERFORMANCE ${JSON.stringify({ ms: Object.fromEntries(timings),
        process_rss_mib: Math.round(process.memoryUsage().rss / 2 ** 20),
        audit_plan: plans[0]['QUERY PLAN'][0] })}`);
    }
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
    const provenance = await request(app).get('/api/v1/audit/lineage').set(authHeaders(warehouseClient))
      .query({ warehouse_id: warehouseId, evidence_id: evidenceId });
    expect(provenance.status, JSON.stringify(provenance.body)).toBe(200);
    expect(provenance.body.data.evidence).toMatchObject({ evidence_id: evidenceId, stock_line_id: stockLineId,
      source_row_id: expect.any(String), status: 'READY' });
    expect(provenance.body.data.evidence).not.toHaveProperty('private_storage_key');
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
    const batchId = await upload(purchasing, 'EXPECTED', warehouseId, runTag);
    const preview = await validate(purchasing, batchId);
    const key = randomUUID();
    const submit = () => commit(purchasing, batchId, preview.fingerprint, preview.issues, key);
    const submitted = await Promise.all([submit(), submit()]);
    expect(submitted.map(({ response }) => response.status)).toEqual([200, 200]);
    expect(submitted.filter(({ response }) => response.body.data.replayed === true)).toHaveLength(1);
    const first = { batchId, fingerprint: preview.fingerprint, issues: preview.issues, key };
    const replay = await commit(purchasing, first.batchId, first.fingerprint, first.issues, first.key);
    expect(replay.response.status, JSON.stringify(replay.response.body)).toBe(200);
    expect(replay.response.body.data).toMatchObject({ batch_id: first.batchId, replayed: true });
    const changedRequest = await commit(purchasing, first.batchId, first.fingerprint, [
      ...first.issues, { severity: 'WARNING', id: randomUUID() },
    ], first.key);
    expect(changedRequest.response.status).toBe(409);
    expect(changedRequest.response.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    const rows = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM inbound_references WHERE warehouse_id=$1', [warehouseId],
    );
    expect(rows.rows[0].count).toBe('2');
    const records = await pool.query<{ mode: string; warehouse_id: string; hashed: boolean }>(
      `SELECT mode, warehouse_id::text, request_hash IS NOT NULL AS hashed
       FROM idempotency_records WHERE action_type='import.commit' AND idempotency_key=$1`,
      [first.key],
    );
    expect(records.rows).toEqual([{ mode: 'UJI', warehouse_id: warehouseId, hashed: true }]);

    const legacyKey = randomUUID();
    await pool.query(
      `INSERT INTO idempotency_records(actor_id, action_type, idempotency_key, status, expires_at, response_payload)
       VALUES ($1, 'import.commit', $2, 'COMPLETED', NOW() + interval '1 hour', $3::jsonb)`,
      [purchasing.actorId, legacyKey, JSON.stringify({
        batch_id: first.batchId, fingerprint: first.fingerprint, committed_count: 2,
      })],
    );
    const legacyReplay = await commit(purchasing, first.batchId, first.fingerprint, first.issues, legacyKey);
    expect(legacyReplay.response.status).toBe(200);
    expect(legacyReplay.response.body.data).toMatchObject({
      batch_id: first.batchId, committed_count: 2, replayed: true,
    });
  }, 120_000);

  it('menserialisasi closing dan receipt biasa dari dua batch untuk inbound yang sama', async () => {
    const tag = randomUUID().slice(0, 8);
    const pool = getDbPool();
    const { rows: [warehouse] } = await pool.query<{ id: string }>(
      'INSERT INTO warehouses(code,name,is_active) VALUES($1,$2,TRUE) RETURNING id::text',
      [`WHL-${tag}`, `Gudang lock ${tag}`],
    );
    await pool.query(
      'INSERT INTO user_warehouses(user_id,warehouse_id) SELECT id,$1 FROM users WHERE username=ANY($2::text[])',
      [warehouse.id, [process.env.SIRIS_UJI_PURCHASING_USERNAME, process.env.SIRIS_UJI_WAREHOUSE_USERNAME]],
    );
    const purchasing = await login('PURCHASING');
    const warehouseUser = await login('WAREHOUSE');
    await uploadValidateCommit(purchasing, 'EXPECTED', warehouse.id, tag);

    const closingId = await upload(warehouseUser, 'RECEIVING', warehouse.id, `${tag}-closing`, {
      mutateRows(rows) { rows.splice(0, 1); },
    });
    const receiptId = await upload(warehouseUser, 'RECEIVING', warehouse.id, `${tag}-receipt`, {
      mutateRows(rows) { rows.splice(1, 1); },
    });
    const closingPreview = await validate(warehouseUser, closingId);
    const receiptPreview = await validate(warehouseUser, receiptId);
    const actor = { actor_id: warehouseUser.actorId, role: 'WAREHOUSE' as const, warehouse_ids: [warehouse.id] };
    const inputFor = (batchId: string, preview: Awaited<ReturnType<typeof validate>>) => ({
      actor, batchId, previewFingerprint: preview.fingerprint, correlationId: randomUUID(),
      idempotencyKey: randomUUID(), warningSetHash: preview.warning_set_hash,
    });

    const closingHeld = Promise.withResolvers<number>();
    const releaseClosing = Promise.withResolvers<void>();
    const realWriter = DOMAIN_COMMIT_WRITERS.RECEIVING;
    const closing = commitDomainBatch(pool, inputFor(closingId, closingPreview), {
      ...DOMAIN_COMMIT_WRITERS,
      RECEIVING: {
        ...realWriter,
        async write(client, context) {
          await realWriter.write(client, context);
          const { rows: [backend] } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
          closingHeld.resolve(backend.pid);
          await releaseClosing.promise;
        },
      },
    });
    void closing.catch(closingHeld.reject);
    let blocked = false;
    let receipt: Promise<Awaited<ReturnType<typeof commitDomainBatch>>> | undefined;
    try {
      const closingPid = await closingHeld.promise;
      receipt = commitDomainBatch(pool, inputFor(receiptId, receiptPreview));
      void receipt.catch(() => undefined);
      for (let attempt = 0; attempt < 30 && !blocked; attempt++) {
        const { rows: [waiting] } = await pool.query<{ blocked: boolean }>(
          'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked', [closingPid],
        );
        blocked = waiting.blocked;
        if (!blocked) await pause(10);
      }
    } finally {
      releaseClosing.resolve();
      await Promise.allSettled([closing, ...(receipt ? [receipt] : [])]);
    }
    expect(blocked).toBe(true);
    const [closed, rejected] = await Promise.allSettled([closing, receipt!]);
    expect(closed.status).toBe('fulfilled');
    expect(rejected).toMatchObject({ status: 'rejected', reason: { code: 'PREVIEW_STALE' } });
    const { rows } = await pool.query(
      `SELECT e.is_closing FROM receiving_events e
       JOIN inbound_references r ON r.id=e.inbound_id WHERE r.warehouse_id=$1`, [warehouse.id],
    );
    expect(rows).toEqual([{ is_closing: true }]);
  }, 15_000);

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

    const nextBatch = await upload(purchasing, 'EXPECTED', warehouseId, `${runTag}-new`, {
      mutateRows(rows) {
        for (const row of rows) row.normalized.source_ref = `NEW-${row.row_number}-${runTag}`;
      },
    });
    const preview = await validate(purchasing, nextBatch);
    const input = {
      actor: { actor_id: purchasing.actorId, role: 'PURCHASING' as const, warehouse_ids: [warehouseId] },
      batchId: nextBatch, previewFingerprint: preview.fingerprint, correlationId: randomUUID(),
      idempotencyKey: randomUUID(), warningSetHash: preview.warning_set_hash,
    };
    await expect(commitDomainBatch(pool, input, {
      ...DOMAIN_COMMIT_WRITERS,
      EXPECTED: {
        ...DOMAIN_COMMIT_WRITERS.EXPECTED,
        async write(client, context) {
          await DOMAIN_COMMIT_WRITERS.EXPECTED.write(client, { ...context, rows: context.rows?.slice(0, 1) });
          const inserted = await client.query('SELECT 1 FROM inbound_references WHERE warehouse_id=$1 AND source_ref=$2',
            [warehouseId, `NEW-1-${runTag}`]);
          expect(inserted.rowCount).toBe(1);
          throw new Error('Injected failure after a real domain insert');
        },
      },
    })).rejects.toThrow('Injected failure after a real domain insert');

    const domainRows = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM inbound_references WHERE warehouse_id=$1', [warehouseId],
    );
    expect(domainRows.rows[0].count).toBe('2');
    const batchState = await pool.query<{ status: string }>(
      'SELECT status FROM import_batches WHERE id=$1', [nextBatch],
    );
    expect(batchState.rows[0].status).toBe('VALIDATED');
    const reservation = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM idempotency_records WHERE action_type='import.commit' AND idempotency_key=$1",
      [input.idempotencyKey],
    );
    expect(reservation.rows[0].count).toBe('0');
    const audit = await pool.query<{ outcome: string }>(
      `SELECT outcome FROM audit_events WHERE action='import.commit' AND batch_id=$1`, [nextBatch],
    );
    expect(audit.rows.map((row) => row.outcome)).toContain('FAILURE');
    const ack = await pool.query('SELECT 1 FROM import_warning_acknowledgments WHERE preview_id=$1', [preview.preview_revision_id]);
    expect(ack.rowCount).toBe(0);
    const lostCommitReply = {
      async connect() {
        const connection = await pool.connect();
        let replyLost = false;
        const disconnected = Object.assign(new Error('Simulated commit acknowledgment loss'), { code: 'ECONNRESET' });
        return {
          release: (error?: Error) => connection.release(error),
          async query(statement: string, values?: unknown[]) {
            if (replyLost) throw disconnected;
            const result = await connection.query(statement, values);
            if (statement === 'COMMIT') {
              replyLost = true;
              throw disconnected;
            }
            return result;
          },
        };
      },
    } as unknown as Pool;
    await expect(commitDomainBatch(lostCommitReply, input)).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    await expect(commitDomainBatch(pool, input)).resolves.toMatchObject({
      state: 'COMMITTED', committed_count: 2, replayed: true,
    });
    const finalAudit = await pool.query<{ outcome: string }>(
      `SELECT outcome FROM audit_events WHERE action='import.commit' AND batch_id=$1 ORDER BY outcome`, [nextBatch],
    );
    expect(finalAudit.rows).toEqual([{ outcome: 'FAILURE' }, { outcome: 'SUCCESS' }]);
  }, 120_000);
  it('menolak duplikat pada lima import kind, termasuk material COUNT dengan UOM berbeda', async () => {
    const { warehouseId, cutoffId, tag } = await createImportTestWarehouse();
    const purchasing = await login('PURCHASING');
    const warehouse = await login('WAREHOUSE');
    await uploadValidateCommit(purchasing, 'EXPECTED', warehouseId, tag);
    const kinds = ['EXPECTED', 'COMMITMENT', 'RECEIVING', 'STOCK', 'COUNT'] as const;
    for (const kind of kinds) {
      const actor = kind === 'EXPECTED' || kind === 'COMMITMENT' ? purchasing : warehouse;
      const id = await upload(actor, kind, warehouseId, `${tag}-duplicate`, {
        cutoffId: kind === 'STOCK' || kind === 'COUNT' ? cutoffId : undefined,
        mutateRows(rows) {
          const first = rows[0];
          rows.push({ ...first, row_number: 3, normalized: { ...first.normalized } });
        },
      });
      const invalid = await validate(actor, id, 'INVALID');
      expect(invalid.issues).toContainEqual(expect.objectContaining({ code: 'DUPLICATE_SOURCE', severity: 'ERROR' }));
      const forbidden = await request(app).post(`/api/v1/imports/${id}/commit`)
        .set(csrfHeaders(actor)).set('Idempotency-Key', randomUUID())
        .send({ preview_fingerprint: invalid.fingerprint, warning_set_hash: invalid.warning_set_hash });
      expect(forbidden.status).toBe(409);
      expect(forbidden.body.error.code).toBe('BATCH_STATE_INVALID');
    }
    const multiUom = await upload(warehouse, 'COUNT', warehouseId, `${tag}-multi-uom`, {
      cutoffId, mutateRows(rows) {
        const first = rows[0];
        rows.push({ ...first, row_number: 3, normalized: { ...first.normalized, uom: 'PCS' } });
      },
    });
    expect((await validate(warehouse, multiUom, 'INVALID')).issues)
      .toContainEqual(expect.objectContaining({ code: 'AMBIGUOUS_PAIR', severity: 'ERROR' }));
    const stock = await uploadValidateCommit(warehouse, 'STOCK', warehouseId, tag, { cutoffId });
    const repeatedStock = await upload(warehouse, 'STOCK', warehouseId, `${tag}-different-transport`, { cutoffId });
    const replayStock = await validate(warehouse, repeatedStock, 'INVALID');
    expect(replayStock).toMatchObject({ duplicate_of_batch_id: stock.batchId });
    const changedStock = await upload(warehouse, 'STOCK', warehouseId, tag, {
      cutoffId, mutateRows(rows) {
        rows[0].normalized.system_quantity = '11';
        rows[0].raw = { ...rows[0].raw, 'QTY AKHIR': '11' };
      },
    });
    expect((await validate(warehouse, changedStock, 'INVALID')).issues)
      .toContainEqual(expect.objectContaining({ code: 'DUPLICATE_SOURCE', severity: 'ERROR', field: 'source_reference' }));

    const legacyCutoff = randomUUID();
    const pool = getDbPool();
    await pool.query(
      `INSERT INTO cutoff_contexts(id,warehouse_id,cutoff_date,cutoff_time,mode,status)
       VALUES($1,$2,'2026-12-13','23:59:00','UJI','SIMULATED')`, [legacyCutoff, warehouseId],
    );
    const legacyId = await upload(warehouse, 'STOCK', warehouseId, `${tag}-legacy`, { cutoffId: legacyCutoff });
    const legacyActor = { actor_id: warehouse.actorId, role: 'WAREHOUSE' as const, warehouse_ids: [warehouseId] };
    // Reproduce a pre-020 commit with domain rows and no inventory content hash.
    await withTransaction(pool, 'READ COMMITTED', async (client) => {
      const batch = await PostgresImportStagingRepository.findOwnedBatch(client, legacyId, legacyActor, true);
      await DOMAIN_COMMIT_WRITERS.STOCK.write(client, {
        batch: batch!, actor: legacyActor, correlationId: randomUUID(), idempotencyKey: randomUUID(),
      });
      await client.query("UPDATE import_batches SET status='COMMITTED' WHERE id=$1", [legacyId]);
    });
    const legacyRepeat = await upload(warehouse, 'STOCK', warehouseId, `${tag}-reimport-legacy`, { cutoffId: legacyCutoff });
    expect(await validate(warehouse, legacyRepeat, 'INVALID')).toMatchObject({ duplicate_of_batch_id: legacyId });
  }, 30_000);

  it('mengakui lebih dari 100 warning melalui ID legacy dan mengikat hash serta ID pada revisi', async () => {
    const { warehouseId, tag } = await createImportTestWarehouse();
    const actor = await login('PURCHASING');
    const batchId = await upload(actor, 'EXPECTED', warehouseId, tag, {
      mutateRows(rows) {
        const sample = rows[0];
        rows.splice(0, rows.length, ...Array.from({ length: 110 }, (_, index) => ({
          ...sample, row_number: index + 1,
          normalized: { ...sample.normalized, source_ref: `WARN-${tag}-${index}` },
        })));
      },
    });
    const first = await validate(actor, batchId);
    expect(first.issues.filter((issue) => issue.severity === 'WARNING')).toHaveLength(110);
    expect(first.warning_groups).toEqual([expect.objectContaining({
      count: 110, affected_row_numbers: Array.from({ length: 110 }, (_, index) => index + 1),
    })]);
    const send = (body: Record<string, unknown>) => request(app).post(`/api/v1/imports/${batchId}/commit`)
      .set(csrfHeaders(actor)).set('Idempotency-Key', randomUUID()).send(body);
    const missing = await send({ preview_fingerprint: first.fingerprint });
    expect(missing.body.error.code).toBe('WARNING_ACKNOWLEDGEMENT_OPEN');
    const wrongHash = await send({ preview_fingerprint: first.fingerprint, warning_set_hash: '0'.repeat(64) });
    expect(wrongHash.body.error.code).toBe('WARNING_ACKNOWLEDGEMENT_OPEN');

    const current = await validate(actor, batchId);
    expect(current.warning_set_hash).not.toBe(first.warning_set_hash);
    const stale = await send({ preview_fingerprint: first.fingerprint, warning_set_hash: first.warning_set_hash });
    expect(stale.body.error.code).toBe('PREVIEW_CHANGED');
    const staleAck = await send({ preview_fingerprint: current.fingerprint, warning_set_hash: first.warning_set_hash });
    expect(staleAck.body.error.code).toBe('WARNING_ACKNOWLEDGEMENT_OPEN');
    const staleIds = await commit(actor, batchId, current.fingerprint, first.issues);
    expect(staleIds.response.body.error.code).toBe('WARNING_ACKNOWLEDGEMENT_OPEN');
    const committed = await commit(actor, batchId, current.fingerprint, current.issues);
    expect(committed.response.status).toBe(200);
    expect(committed.response.body.data.committed_count).toBe(110);
    const { rows } = await getDbPool().query(
      `SELECT actor_id::text, jsonb_array_length(issue_ids) AS count FROM import_warning_acknowledgments
       WHERE preview_id=$1`, [current.preview_revision_id],
    );
    expect(rows).toEqual([{ actor_id: actor.actorId, count: 110 }]);
  }, 30_000);

  it('menolak perubahan referensi relevan dan mempertahankan preview ketika master lain berubah', async () => {
    const { warehouseId, tag } = await createImportTestWarehouse();
    const actor = await login('PURCHASING');
    const pool = getDbPool();
    const materialCode = `MAT-${tag}`;
    const otherCode = `OTHER-${tag}`;
    await pool.query("INSERT INTO materials(code, mode, name) VALUES ($1, 'UJI', $1), ($2, 'UJI', $2)", [materialCode, otherCode]);
    const stage = (suffix: string) => upload(actor, 'EXPECTED', warehouseId, `${tag}-${suffix}`, {
      mutateRows(rows) {
        for (const row of rows) {
          row.normalized.material_code = materialCode;
          row.normalized.source_ref = `${tag}-${suffix}-${row.row_number}`;
        }
      },
    });
    const goodId = await stage('good');
    const good = await validate(actor, goodId);
    await pool.query("UPDATE materials SET code=$1 WHERE code=$2 AND mode='UJI'", [`${otherCode}-updated`, otherCode]);
    const stable = await request(app).get(`/api/v1/imports/${goodId}/preview`).set(authHeaders(actor));
    expect(stable.status).toBe(200);
    expect(stable.body.data.fingerprint).toBe(good.fingerprint);
    const goodResult = await request(app).post(`/api/v1/imports/${goodId}/commit`)
      .set(csrfHeaders(actor)).set('Idempotency-Key', randomUUID())
      .send({ preview_fingerprint: good.fingerprint, warning_set_hash: good.warning_set_hash });
    expect(goodResult.status).toBe(200);

    const staleId = await stage('stale');
    const stale = await validate(actor, staleId);
    await pool.query("UPDATE materials SET code=$1 WHERE code=$2 AND mode='UJI'", [`${materialCode}-updated`, materialCode]);
    const rejected = await commit(actor, staleId, stale.fingerprint, stale.issues);
    expect(rejected.response.status).toBe(409);
    expect(rejected.response.body.error.code).toBe('PREVIEW_STALE');
    const recovery = await request(app).get(`/api/v1/imports/${staleId}/recovery`).set(authHeaders(actor));
    expect(recovery.body.data).toMatchObject({ outcome: 'CHANGED', allowed_actions: ['REVALIDATE'] });
    await pool.query("INSERT INTO materials(code, mode, name) VALUES ($1,'UJI',$1)", [materialCode]);
    const recover = await request(app).post(`/api/v1/imports/${staleId}/recovery`)
      .set(csrfHeaders(actor)).set('Idempotency-Key', randomUUID()).send({ action: 'REVALIDATE' });
    expect(recover.status, JSON.stringify(recover.body)).toBe(200);
    expect(recover.body.data.preview).toMatchObject({ status: 'VALID' });
    const current = recover.body.data.preview;
    expect(current.preview_revision_id).not.toBe(stale.preview_revision_id);
    expect((await commit(actor, staleId, current.fingerprint, current.issues)).response.status).toBe(200);
  }, 30_000);

  it('menolak concurrent duplicate business key saat lookup absent berubah dan memutar ulang key pemenang', async () => {
    const { warehouseId, tag } = await createImportTestWarehouse();
    const actor = await login('PURCHASING');
    const first = await upload(actor, 'EXPECTED', warehouseId, `${tag}-1`);
    const second = await upload(actor, 'EXPECTED', warehouseId, `${tag}-2`);
    const previews = await Promise.all([validate(actor, first), validate(actor, second)]);
    const results = await Promise.all([
      commit(actor, first, previews[0].fingerprint, previews[0].issues),
      commit(actor, second, previews[1].fingerprint, previews[1].issues),
    ]);
    expect(results.map((item) => item.response.status).sort()).toEqual([200, 409]);
    expect(results.find((item) => item.response.status === 409)?.response.body.error.code).toBe('PREVIEW_STALE');
    const winner = results.findIndex((item) => item.response.status === 200);
    const winnerId = [first, second][winner];
    const replay = await commit(actor, winnerId, previews[winner].fingerprint, previews[winner].issues, results[winner].key);
    expect(replay.response.body.data).toMatchObject({ replayed: true, batch_id: winnerId, committed_count: 2 });
    const records = await getDbPool().query('SELECT 1 FROM inbound_references WHERE warehouse_id=$1', [warehouseId]);
    expect(records.rowCount).toBe(2);
  }, 30_000);

  it('mempertahankan konflik key lintas gudang dan menolak preview ACTUAL serta replay setelah izin dicabut', async () => {
    const firstScope = await createImportTestWarehouse();
    const secondScope = await createImportTestWarehouse();
    const actor = await login('PURCHASING');
    const first = await upload(actor, 'EXPECTED', firstScope.warehouseId, firstScope.tag);
    const second = await upload(actor, 'EXPECTED', secondScope.warehouseId, secondScope.tag);
    const firstPreview = await validate(actor, first);
    const secondPreview = await validate(actor, second);
    const key = randomUUID();
    expect((await commit(actor, first, firstPreview.fingerprint, firstPreview.issues, key)).response.status).toBe(200);
    const collision = await commit(actor, second, secondPreview.fingerprint, secondPreview.issues, key);
    expect(collision.response.status).toBe(409);
    expect(collision.response.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    const pool = getDbPool();
    const { rows: [actual] } = await pool.query<{ id: string }>(
      `INSERT INTO import_batches(warehouse_id,kind,mode,status,file_name,file_size_bytes,row_count,created_by)
       VALUES($1,'EXPECTED','ACTUAL','STAGED','scope-check.csv',1,0,$2) RETURNING id::text`,
      [firstScope.warehouseId, actor.actorId],
    );
    const modeDenied = await request(app).get(`/api/v1/imports/${actual.id}/preview`).set(authHeaders(actor));
    expect(modeDenied.status).toBe(422);
    expect(modeDenied.body.error.code).toBe('MODE_NOT_ENABLED');

    await pool.query('DELETE FROM user_warehouses WHERE user_id=$1 AND warehouse_id=$2',
      [actor.actorId, firstScope.warehouseId]);
    const hiddenActual = await request(app).get(`/api/v1/imports/${actual.id}/preview`).set(authHeaders(actor));
    expect(hiddenActual.status).toBe(404);
    expect(hiddenActual.body.error.code).toBe('NOT_FOUND');
    const denied = await commit(actor, first, firstPreview.fingerprint, firstPreview.issues, key);
    expect(denied.response.status).toBe(404);
    expect(denied.response.body.error.code).toBe('NOT_FOUND');
    const secondResult = await commit(actor, second, secondPreview.fingerprint, secondPreview.issues);
    expect(secondResult.response.status).toBe(200);
  }, 30_000);

  it('menjaga line UJI, janji asli, chain koreksi, dan closing dalam history serta assessment', async () => {
    const { warehouseId, tag } = await createImportTestWarehouse();
    const foreignWarehouse = await createImportTestWarehouse();
    const purchasing = await login('PURCHASING');
    const warehouse = await login('WAREHOUSE');
    const inboundRef = `PO-${tag}-01-S1`;
    const otherLine = `PO-${tag}-02-S1`;
    const otherSchedule = `PO-${tag}-01-S2`;
    const materialCode = `MAT-IN-${tag}`;
    const supplierCode = `SUP-IN-${tag}`;
    await getDbPool().query("INSERT INTO materials(code,mode,name) VALUES($1,'UJI',$1)", [materialCode]);
    await getDbPool().query("INSERT INTO suppliers(code,mode,name) VALUES($1,'UJI','Supplier Snapshot Phase 3')", [supplierCode]);

    await uploadValidateCommit(purchasing, 'EXPECTED', warehouseId, tag, {
      mutateRows(rows) {
        rows[0].normalized = { ...rows[0].normalized, source_ref: inboundRef,
          material_code: materialCode, supplier_code: supplierCode, requested_date: '2026-12-11',
          release_date: '2026-12-09', expected_quantity: '100' };
        rows[1].normalized.source_ref = otherLine;
        rows.push({ ...rows[0], row_number: 3, normalized: { ...rows[0].normalized, source_ref: otherSchedule } });
      },
    });
    await expect(getDbPool().query(
      "UPDATE inbound_references SET requested_date='2026-12-30' WHERE warehouse_id=$1 AND source_ref=$2",
      [warehouseId, inboundRef],
    )).rejects.toMatchObject({ code: '55000' });
    await getDbPool().query("UPDATE materials SET code=$2 WHERE code=$1 AND mode='UJI'", [materialCode, `${materialCode}-RENAMED`]);
    await getDbPool().query("UPDATE suppliers SET code=$2, name='Supplier Renamed' WHERE code=$1 AND mode='UJI'", [supplierCode, `${supplierCode}-RENAMED`]);

    const commitments = (closingChange = false) => ({
      mutateRows(rows: UploadedFixture['rows']) {
        const initial = { inbound_source_ref: inboundRef, event_ref: 'PROMISE-INITIAL', event_type: 'INITIAL',
          promised_date: '2026-12-12', event_at: '2026-12-10T09:00:00+07:00' };
        const change = { ...initial, event_type: 'CHANGE', event_ref: closingChange ? 'BACKDATED-CHANGE' : 'PROMISE-CHANGE',
          promised_date: '2026-12-13', event_at: '2026-12-12T08:00:00+07:00' };
        rows.splice(0, rows.length, ...(closingChange ? [change] : [initial, change]).map((normalized, index) =>
          ({ row_number: index + 1, normalized })));
      },
    });
    await uploadValidateCommit(purchasing, 'COMMITMENT', warehouseId, tag, commitments());
    const physical = '2026-12-12T00:30:00.000001+07:00';
    const first = { inbound_source_ref: inboundRef, event_ref: 'RECEIPT-A', received_quantity: '8.000000',
      uom: 'KG', received_at: physical, is_closing: false, closing_reference: null };
    const correction = { ...first, event_ref: 'RECEIPT-B', received_quantity: '10.000000',
      supersedes_event_ref: 'RECEIPT-A', correction_event_at: '2026-12-13T00:00:00.000000+07:00' };
    const replacement = { ...correction, event_ref: 'RECEIPT-C', received_quantity: '11.500000',
      supersedes_event_ref: 'RECEIPT-B', correction_event_at: '2026-12-13T16:00:00+07:00' };
    const receiptInput = (...events: Record<string, unknown>[]) => ({
      mutateRows(rows: UploadedFixture['rows']) {
        rows.splice(0, rows.length, ...events.map((normalized, index) => ({ row_number: index + 1, normalized })));
      },
    });
    const foreignReceipt = await upload(warehouse, 'RECEIVING', foreignWarehouse.warehouseId,
      `${tag}-cross-warehouse`, receiptInput(first));
    expect((await validate(warehouse, foreignReceipt, 'INVALID')).issues)
      .toContainEqual(expect.objectContaining({ code: 'MISSING_REFERENCE', field: 'inbound_source_ref' }));
    await uploadValidateCommit(warehouse, 'RECEIVING', warehouseId, `${tag}-first`, receiptInput(first));
    await uploadValidateCommit(warehouse, 'RECEIVING', warehouseId, `${tag}-correct`, receiptInput(correction));

    const assessment = async (asOf: string) => {
      const response = await request(app).get('/api/v1/inbound/exceptions')
        .set(authHeaders(warehouse)).query({ warehouse_id: warehouseId, as_of: asOf });
      expect(response.status).toBe(200);
      return {
        item: response.body.data.items.find((item: { source_ref: string }) => item.source_ref === inboundRef),
        all: response.body.data.items, summary: response.body.data.summary,
      };
    };
    const before = await assessment('2026-12-12');
    expect(before.all.map((item: { source_ref: string }) => item.source_ref).sort()).toEqual([inboundRef, otherLine, otherSchedule].sort());
    expect(new Set(before.all.map((item: { inbound_id: string }) => item.inbound_id)).size).toBe(3);
    expect(before.item).toMatchObject({ supplier_code: supplierCode, supplier_name: 'Supplier Snapshot Phase 3',
      assessment: { lifecycle: 'OPEN', requested_date: '2026-12-11', release_date: '2026-12-09',
        original_commitment: { promised_date: '2026-12-12' }, effective_commitment: { promised_date: '2026-12-13' },
        quantity: { observed_received_quantity: '8.000000', progress: 'PARTIAL' },
      } });
    const after = await assessment('2026-12-13');
    expect(after.item.assessment).toMatchObject({ lifecycle: 'OPEN', active_receipt_refs: ['RECEIPT-B'],
      quantity: { observed_received_quantity: '10.000000', last_observed_receipt_at: '2026-12-11T17:30:00.000001Z' } });

    const invalidCorrection = await upload(warehouse, 'RECEIVING', warehouseId, `${tag}-bad-correction`, receiptInput(
      { ...correction, event_ref: 'FORK', correction_event_at: '2026-12-14T00:00:00+07:00' },
      { ...replacement, inbound_source_ref: otherSchedule, event_ref: 'CROSS-INBOUND' },
    ));
    const rejectedCorrection = await validate(warehouse, invalidCorrection, 'INVALID');
    expect(rejectedCorrection.issues.filter((issue) => issue.code === 'INVALID_CORRECTION')).toHaveLength(2);
    const refused = await commit(warehouse, invalidCorrection, rejectedCorrection.fingerprint, rejectedCorrection.issues);
    expect(refused.response.status).toBe(409);
    expect(refused.response.body.error.code).toBe('BATCH_STATE_INVALID');
    const { rows: [originalRecord] } = await getDbPool().query<{ id: string; inbound_id: string; source_row_id: string }>(
      `SELECT e.id::text, e.inbound_id::text, e.source_row_id::text FROM receiving_events e
       JOIN inbound_references r ON r.id=e.inbound_id WHERE r.warehouse_id=$1 AND e.event_ref='RECEIPT-A'`, [warehouseId],
    );
    await expect(getDbPool().query(
      `INSERT INTO receiving_events(inbound_id,event_ref,received_quantity,uom,received_at,is_closing,
                                    source_row_id,supersedes_receiving_id,correction_event_at)
       VALUES($1,'DIRECT-FORK',10,'KG',$2,false,$3,$4,'2026-12-14T00:00:00+07:00')`,
      [originalRecord.inbound_id, physical, originalRecord.source_row_id, originalRecord.id],
    )).rejects.toMatchObject({ code: '23505' });
    await uploadValidateCommit(warehouse, 'RECEIVING', warehouseId, `${tag}-replace-again`, receiptInput(replacement));
    const quantity = { ...first, event_ref: 'LATE-DAY-RECEIPT-1', received_quantity: '14.000000',
      received_at: '2026-12-13T23:59:59.999999+07:00' };
    await uploadValidateCommit(warehouse, 'RECEIVING', warehouseId, `${tag}-partial`, receiptInput(quantity,
      { ...quantity, event_ref: 'LATE-DAY-RECEIPT-2', received_quantity: '14.500000' }));
    const tooEarly = await upload(warehouse, 'RECEIVING', warehouseId, `${tag}-early-close`, receiptInput({
      ...first, event_ref: 'EARLY-CLOSE', received_quantity: '0',
      received_at: '2026-12-13T15:00:00+07:00', is_closing: true, closing_reference: 'EARLY',
    }));
    expect((await validate(warehouse, tooEarly, 'INVALID')).issues)
      .toContainEqual(expect.objectContaining({ code: 'INVALID_CLOSING', field: 'received_at' }));

    const closure = { ...first, event_ref: 'CLOSING', received_quantity: '0', is_closing: true,
      closing_reference: 'UJI-CLOSURE', received_at: '2026-12-14T00:00:00+07:00' };
    await uploadValidateCommit(warehouse, 'RECEIVING', warehouseId, `${tag}-close`, receiptInput(closure));
    const open = await assessment('2026-12-13');
    expect(open.item.final_exceptions).toEqual([]);
    expect(open.item.assessment).toMatchObject({ lifecycle: 'OPEN', quantity: {
      progress: 'PARTIAL', observed_received_quantity: '40.000000', remaining_quantity: '60.000000',
    } });
    const final = await assessment('2026-12-14');
    expect(final.item.assessment).toMatchObject({ lifecycle: 'FINAL', closing_reference: 'UJI-CLOSURE',
      quantity: { status: 'SHORT', observed_received_quantity: '40.000000' },
      time: { status: 'LATE', basis: 'CLOSING_PROXY', physical_delivery_at: null },
      closing_at: '2026-12-13T17:00:00.000000Z',
    });
    expect(final.item.final_exceptions).toEqual(['delivery delay', 'quantity mismatch']);
    expect(final.summary).toMatchObject({ quantity_exception_count: 1, time_exception_count: 1 });
    const getNotices = () => request(app).get('/api/v1/inbound/notifications')
      .set(authHeaders(warehouse)).query({ warehouse_id: warehouseId, as_of: '2026-12-14' });
    const notices = await getNotices();
    expect(notices.status).toBe(200);
    const match = (items: Array<{ inbound_id: string; notification_id: string }>) =>
      items.filter((item) => item.inbound_id === final.item.inbound_id);
    const related = match(notices.body.data.items);
    expect(related).toEqual(expect.arrayContaining(['delivery_delay', 'quantity_mismatch'].map((category) =>
      expect.objectContaining({ category, lifecycle: 'FINAL', quantity: final.item.assessment.quantity,
        time: final.item.assessment.time, rules_version: final.item.assessment.rules_version }))));
    expect(related).toHaveLength(2);
    expect(match((await getNotices()).body.data.items)).toEqual(related);
    const metrics = await request(app).get('/api/v1/inbound/metrics').set(authHeaders(purchasing))
      .query({ warehouse_id: warehouseId, as_of: '2026-12-14' });
    expect(metrics.status).toBe(200);
    expect(metrics.body.data.metrics).toMatchObject({ otd_r: { value: null, insufficient_data: true },
      otd_c: { value: null, insufficient_data: true }, s_lead: { value: null, insufficient_data: true } });
    for (const [kind, actor, options] of [
      ['RECEIVING', warehouse, receiptInput({ ...first, event_ref: 'BACKDATE' })],
      ['RECEIVING', warehouse, receiptInput({ ...closure, event_ref: 'CLOSING-DUP' })],
      ['RECEIVING', warehouse, receiptInput({ ...replacement, event_ref: 'BACKDATED-CORRECTION',
        supersedes_event_ref: 'RECEIPT-C', correction_event_at: '2026-12-13T17:00:00+07:00' })],
      ['COMMITMENT', purchasing, commitments(true)],
    ] as const) {
      const id = await upload(actor, kind, warehouseId, `${tag}-blocked`, options);
      expect((await validate(actor, id, 'INVALID')).issues).toContainEqual(expect.objectContaining({ code: 'INVALID_CLOSING' }));
    }

    const correctionBatch = await getDbPool().query<{ batch_id: string }>(
      `SELECT sr.batch_id::text FROM receiving_events r JOIN inbound_references i ON i.id=r.inbound_id
       JOIN staging_rows sr ON sr.id=r.source_row_id WHERE i.warehouse_id=$1 AND r.event_ref='RECEIPT-C'`, [warehouseId],
    );
    const correctionLineage = await request(app).get('/api/v1/audit/lineage').set(authHeaders(warehouse))
      .query({ warehouse_id: warehouseId, batch_id: correctionBatch.rows[0].batch_id });
    expect(correctionLineage.status, JSON.stringify(correctionLineage.body)).toBe(200);
    expect(correctionLineage.body.data.rows[0]).toMatchObject({
      association_status: 'LINKED',
      domain_records: [{ type: 'RECEIVING', event_ref: 'RECEIPT-C', supersedes_id: expect.any(String) }],
    });

    const history = (asOf: string, cursor?: string, limit = 100) => request(app)
      .get('/api/v1/inbound/history').set(authHeaders(warehouse))
      .query({ warehouse_id: warehouseId, as_of: asOf, limit, ...(cursor ? { cursor } : {}) });
    const historyBefore = await history('2026-12-12');
    expect(historyBefore.body.data.items).toContainEqual(expect.objectContaining({
      event_ref: 'RECEIPT-A', receipt_status: 'ACTIVE', occurred_at_exact: '2026-12-11T17:30:00.000001Z',
      material_code: materialCode, supplier_code: supplierCode,
    }));
    const historyAfter = await history('2026-12-14');
    expect(historyAfter.body.data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ event_ref: 'RECEIPT-A', receipt_status: 'SUPERSEDED' }),
      expect.objectContaining({ event_ref: 'RECEIPT-B', receipt_status: 'SUPERSEDED', supersedes_event_ref: 'RECEIPT-A',
        receipt_event_kind: 'CORRECTION', recorded_at: expect.any(String), source_batch_id: expect.any(String) }),
      expect.objectContaining({ event_ref: 'RECEIPT-C', receipt_status: 'ACTIVE', supersedes_event_ref: 'RECEIPT-B' }),
      expect.objectContaining({ event_ref: 'CLOSING', closing_reference: 'UJI-CLOSURE' }),
    ]));
    const page = await history('2026-12-14', undefined, 1);
    expect(page.body.data.next_cursor).toEqual(expect.any(String));
    const anotherBoundary = await history('2026-12-13', page.body.data.next_cursor, 1);
    expect(anotherBoundary.status).toBe(400);
    const next = await history('2026-12-14', page.body.data.next_cursor, 1);
    expect(next.status).toBe(200);
    expect(next.body.data.items[0].event_id).not.toBe(page.body.data.items[0].event_id);
    const tiedFirst = await history('2026-12-13', undefined, 1);
    const tiedSecond = await history('2026-12-13', tiedFirst.body.data.next_cursor, 1);
    expect([tiedFirst.body.data.items[0].event_ref, tiedSecond.body.data.items[0].event_ref].sort())
      .toEqual(['LATE-DAY-RECEIPT-1', 'LATE-DAY-RECEIPT-2']);
    expect(tiedSecond.body.data.items[0].occurred_at_exact).toBe(tiedFirst.body.data.items[0].occurred_at_exact);
  }, 30_000);

  it('menjaga counted zero dan baris di luar planned population pada rekonsiliasi UJI', async () => {
    const { warehouseId, cutoffId, tag } = await createImportTestWarehouse();
    const warehouse = await login('WAREHOUSE');
    const basis = { type: 'UJI_ALIGNED_ON_HAND', scenario_ref: 'population', population_ref: 'declared',
      effective_at: '2026-12-12T01:00:00Z' };
    await uploadValidateCommit(warehouse, 'STOCK', warehouseId, tag, {
      cutoffId, inventoryBasis: { ...basis, revision: 'S1' },
    });
    await uploadValidateCommit(warehouse, 'COUNT', warehouseId, tag, {
      cutoffId, inventoryBasis: { ...basis, revision: 'C1', stock_revision: 'S1',
        planned_material_codes: ['UJI-MAT-01', 'UJI-MAT-03'] },
      mutateRows(rows) { rows.splice(1); },
    });
    const preview = await request(app).get('/api/v1/inventory/reconciliation').set(authHeaders(warehouse))
      .query({ warehouse_id: warehouseId });
    const content = preview.body.data;
    expect(content, JSON.stringify(preview.body)).toMatchObject({
      ok: true, population_status: 'DECLARED', lines: [
        expect.objectContaining({ material_code: 'UJI-MAT-01', physical_quantity: '0.000000', variance: '-10.000000' }),
        expect.objectContaining({ material_code: 'UJI-MAT-02', status: 'OUTSIDE_COUNT_POPULATION', variance: null }),
        expect.objectContaining({ material_code: 'UJI-MAT-03', reason: 'BOTH_OBSERVATIONS_MISSING', variance: null }),
      ],
    });
    const saved = await request(app).post('/api/v1/inventory/reconciliations').set(csrfHeaders(warehouse))
      .set('Idempotency-Key', randomUUID()).send({
        stock_snapshot_id: content.stock_snapshot_id, count_session_id: content.count_session_id,
        pair_fingerprint: content.pair_fingerprint,
      });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const detail = await request(app).get('/api/v1/inventory/reconciliations/' + saved.body.data.run_id).set(authHeaders(warehouse));
    expect(detail.body.data).toMatchObject({ result_summary: { comparable_material_count: 1, outside_population_count: 1,
      missing_stock_count: 1, missing_count_count: 1 }, lines: [
      expect.objectContaining({ variance: '-10.000000' }),
      expect.objectContaining({ status: 'OUTSIDE_COUNT_POPULATION', variance: null }),
      expect.objectContaining({ reason: 'BOTH_OBSERVATIONS_MISSING', stock_source_row_id: null, count_source_row_id: null }),
    ] });
  });

  it('menserialisasi ordinary commitment yang menunggu closing pada koneksi PostgreSQL lain', async () => {
    const { warehouseId, tag } = await createImportTestWarehouse();
    const purchasing = await login('PURCHASING');
    const warehouse = await login('WAREHOUSE');
    const pool = getDbPool();
    await uploadValidateCommit(purchasing, 'EXPECTED', warehouseId, tag);
    await uploadValidateCommit(purchasing, 'COMMITMENT', warehouseId, tag, {
      mutateRows(rows) { rows.splice(1, 1); },
    });
    const changeId = await upload(purchasing, 'COMMITMENT', warehouseId, `${tag}-change`, {
      mutateRows(rows) { rows.splice(0, 1); },
    });
    const closingId = await upload(warehouse, 'RECEIVING', warehouseId, `${tag}-close`, {
      mutateRows(rows) { rows.splice(0, 1); },
    });
    const [changePreview, closingPreview] = await Promise.all([validate(purchasing, changeId), validate(warehouse, closingId)]);
    const held = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const closing = commitDomainBatch(pool, {
      actor: { actor_id: warehouse.actorId, role: 'WAREHOUSE', warehouse_ids: [warehouseId] },
      batchId: closingId, previewFingerprint: closingPreview.fingerprint, warningSetHash: closingPreview.warning_set_hash,
      correlationId: randomUUID(), idempotencyKey: randomUUID(),
    }, {
      ...DOMAIN_COMMIT_WRITERS,
      RECEIVING: { ...DOMAIN_COMMIT_WRITERS.RECEIVING,
        async write(client, context) {
          await DOMAIN_COMMIT_WRITERS.RECEIVING.write(client, context);
          const { rows: [backend] } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
          held.resolve(backend.pid);
          await release.promise;
        },
      },
    });
    void closing.catch(held.reject);
    let pending: Promise<Awaited<ReturnType<typeof commit>>> | undefined;
    let blocked = false;
    try {
      const pid = await held.promise;
      pending = commit(purchasing, changeId, changePreview.fingerprint, changePreview.issues);
      void pending.catch(() => undefined);
      for (let attempt = 0; attempt < 30 && !blocked; attempt++) {
        const { rows: [waiting] } = await pool.query<{ blocked: boolean }>(
          'SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked', [pid],
        );
        blocked = waiting.blocked;
        if (!blocked) await pause(10);
      }
    } finally {
      release.resolve();
      await Promise.allSettled([closing, ...(pending ? [pending] : [])]);
    }
    expect(blocked).toBe(true);
    await expect(closing).resolves.toMatchObject({ state: 'COMMITTED' });
    const response = (await pending!).response;
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('PREVIEW_STALE');
    const { rowCount } = await pool.query(
      `SELECT 1 FROM commitment_events c JOIN inbound_references r ON r.id=c.inbound_id
        WHERE r.warehouse_id=$1 AND c.event_type='CHANGE'`, [warehouseId],
    );
    expect(rowCount).toBe(0);
  }, 15_000);

});
