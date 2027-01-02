import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
import { xlsx } from '../../../tests/fixtures/synthetic-xlsx.mjs';
import { createServer as tcpServer } from 'node:net';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { chromium } from 'playwright-core';
import { createServer as viteServer } from 'vite';

const sourceDb = new URL(process.env.DATABASE_MIGRATION_URL ?? '');
assert.equal(sourceDb.hostname, '127.0.0.1');
assert.equal(sourceDb.pathname, '/siris_ci');
const readyDb = new URL(process.env.DATABASE_URL ?? '');
assert.equal(readyDb.host, sourceDb.host);
assert.equal(readyDb.pathname, sourceDb.pathname);
assert.equal(process.env.SIRIS_UJI_AUTH_ENABLED, 'true');
assert.ok(process.env.PRIVATE_STORAGE_ROOT);

async function freePort() {
  const socket = tcpServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
  return port;
}

const [apiPort, webPort] = await Promise.all([freePort(), freePort()]);
const apiBase = `http://127.0.0.1:${apiPort}`;
const origin = `http://127.0.0.1:${webPort}`;
const warehouse = '00000000-0000-4000-8000-000000000001';
const warehouseOther = '00000000-0000-4000-8000-000000000002';
const cutoff = '40000000-0000-4000-8000-000000000001';
const otherCutoff = '40000000-0000-4000-8000-000000000003';
const finalizationGate = join(process.env.PRIVATE_STORAGE_ROOT, 'phase11-release-finalize');
const timings = [];
const captures = [];
const captureDirectory = process.env.SIRIS_PHASE15_SMOKE_EVIDENCE;
const candidate = process.env.SIRIS_PHASE15_CANDIDATE;
if (captureDirectory) {
  assert.match(candidate, /^[a-f0-9]{64}$/);
  await mkdir(captureDirectory, { mode: 0o700, recursive: true });
}
async function captureSmoke(page, role, plan, name, state, warehouseId = warehouse) {
  if (!captureDirectory) return;
  const id = `UJI-WF-${String(captures.length + 1).padStart(3, '0')}`;
  const filename = `${role}_${id}_${name}_${state}.png`;
  const route = new URL(page.url());
  const size = page.viewportSize();
  await page.screenshot({ path: join(captureDirectory, filename), fullPage: true, animations: 'disabled' });
  captures.push({ id, role, plan, name, state, filename, route: route.pathname + route.search,
    size: size.width >= 1024 ? 'desktop' : size.width >= 600 ? 'tablet' : 'mobile',
    width: size.width, height: size.height, candidate, warehouse: warehouseId === warehouse ? 'Frontend UJI A' : 'Frontend UJI B',
    timestamp: new Date().toISOString(), status: 'PASS' });
}
const importPlan = { expected: 'S-04', commitment: 'S-05', receiving: 'S-06', stock: 'S-12', count: 'S-13' };
const exportDirectory = process.env.SIRIS_UAT_EXPORT_DIR;
const exportedSources = [];
if (exportDirectory) {
  assert.ok(isAbsolute(exportDirectory), 'Use an absolute path for the synthetic UAT export');
  await mkdir(dirname(exportDirectory), { recursive: true });
  await mkdir(exportDirectory, { mode: 0o700 });
}
async function measure(label, responsePromise) {
  const response = await responsePromise;
  await response.finished();
  const { responseEnd, requestStart } = response.request().timing();
  timings.push([label, Math.max(0, Math.round(responseEnd - requestStart))]);
  return response;
}
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const incompleteCutoff = '40000000-0000-4000-8000-000000000002';
const db = new pg.Client({ connectionString: sourceDb.href });
await db.connect();
let api;
let exited;
let web;
let browser;
try {
  await db.query(`INSERT INTO warehouses(id,code,name,is_active)
    VALUES ($1,'UJI-FRONTEND-A','Frontend UJI A',true),($2,'UJI-FRONTEND-B','Frontend UJI B',true)`, [warehouse, warehouseOther]);
  await db.query(`INSERT INTO cutoff_contexts(id,warehouse_id,cutoff_date,cutoff_time,mode,status)
    VALUES($1,$2,'2026-12-12','23:59','UJI','SIMULATED')`, [cutoff, warehouse]);
  await db.query(`INSERT INTO cutoff_contexts(id,warehouse_id,cutoff_date,cutoff_time,mode,status)
    VALUES($1,$2,'2026-12-13','23:59','UJI','SIMULATED')`, [incompleteCutoff, warehouse]);
  await db.query(`INSERT INTO cutoff_contexts(id,warehouse_id,cutoff_date,cutoff_time,mode,status)
    VALUES($1,$2,'2026-12-12','22:30','UJI','SIMULATED')`, [otherCutoff, warehouseOther]);
  await db.query("INSERT INTO materials(code,mode,name) VALUES('UJI-MAT-04','UJI','Material Simulasi 04 (UJI)')");
  await db.query(`INSERT INTO user_warehouses(user_id,warehouse_id)
    SELECT id,wid FROM users CROSS JOIN unnest($1::uuid[]) wid WHERE username=ANY($2::text[]) ON CONFLICT DO NOTHING`,
  [[warehouse, warehouseOther], ['WAREHOUSE', 'PURCHASING', 'PRODUCTION', 'MANAGEMENT'].map((role) => process.env[`SIRIS_UJI_${role}_USERNAME`])]);

  const seededDemand = await db.query(`INSERT INTO work_order_materials
    (warehouse_id, work_order_ref, material_id, required_quantity, uom, data_status)
    SELECT $1, 'WO-P10-001', id, 30, 'PCS', 'UJI' FROM materials WHERE code='UJI-MAT-01' AND mode='UJI'`, [warehouse]);
  assert.equal(seededDemand.rowCount, 1);
  await db.query(`INSERT INTO work_order_materials(warehouse_id,work_order_ref,material_id,required_quantity,uom,data_status)
    SELECT $1, 'WO-P11-' || lpad(n::text,3,'0'), m.id, n, 'PCS', 'UJI' FROM generate_series(1,51) n
    CROSS JOIN materials m WHERE m.code='UJI-MAT-01' AND m.mode='UJI'`, [warehouse]);

  api = spawn(process.execPath, [
    '--import', fileURLToPath(new URL('./evidence-finalization.test-hook.mjs', import.meta.url)),
    fileURLToPath(new URL('../../api/dist/server.js', import.meta.url)),
  ], {
    env: { ...process.env, PORT: String(apiPort), ALLOWED_ORIGIN: origin, SIRIS_SESSION_COOKIE_SECURE: 'false',
      SIRIS_BROWSER_FINALIZE_GATE: finalizationGate },
    stdio: 'ignore',
  });
  exited = once(api, 'exit');
  for (let attempt = 0; attempt < 70; attempt++) {
    const response = await fetch(`${apiBase}/ready`).catch(() => null);
    if (response?.ok) break;
    if (attempt === 69) throw new Error('API UJI tidak mencapai readiness.');
    await pause(100);
  }

  process.env.VITE_API_BASE_URL = '/api/v1';
  const webRoot = fileURLToPath(new URL('..', import.meta.url));
  process.chdir(webRoot);
  web = await viteServer({
    root: webRoot,
    server: { host: '127.0.0.1', port: webPort, strictPort: true, proxy: { '/api': { target: apiBase, changeOrigin: true } } },
  });
  await web.listen();
  browser = await chromium.launch({ executablePath: process.env.SIRIS_BROWSER_BIN, headless: true });
  let page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  const go = (path) => page.goto(`${origin}${path}`);
  const selectWarehouse = (id = warehouse) => page.locator('[data-testid="warehouse-switcher"]').first().selectOption(id);
  const openWarehousePage = async (path, warehouseId = warehouse) => {
    await go(path);
    await selectWarehouse(warehouseId);
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  const waitApi = (path, method = 'GET') => page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/v1${path}` && response.request().method() === method);
  async function browserApi(path, { body, key } = {}) {
    return page.evaluate(async ({ path, body, key }) => {
      const csrf = decodeURIComponent(document.cookie.match(/(?:^|; *)siris_csrf=([^;]+)/)?.[1] ?? '');
      const response = await fetch('/api/v1' + path, body ? {
        method: 'POST', body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': key },
      } : undefined);
      const data = (await response.json());
      return { status: response.status, data: data.data, code: data.error?.code };
    }, { path, body, key });
  }

  const snippet = async (response) => {
    const body = await response.json();
    return body.error ? body.error.code : String(response.status());
  };

  async function loginAs(role, path) {
    await go(path);
    await page.waitForURL(/\/login(?:\?|$)/, { waitUntil: 'domcontentloaded' });
    await page.locator('#username').fill(process.env[`SIRIS_UJI_${role}_USERNAME`]);
    await page.locator('#password').fill(process.env[`SIRIS_UJI_${role}_PASSWORD`]);
    const login = waitApi('/auth/login', 'POST');
    await button('Masuk ke Aplikasi').click();
    assert.equal((await login).status(), 200);
    await page.waitForURL(`${origin}${path}`, { waitUntil: 'domcontentloaded' });
  }

  const importBasis = {
    type: 'UJI_ALIGNED_ON_HAND', scenario_ref: 'phase11-browser', population_ref: 'phase11-browser',
    effective_at: '2026-12-12T07:00:00Z', revision: 'stock-1',
  };
  const tabularFormat = process.env.SIRIS_IMPORT_SMOKE_FORMAT ?? 'xlsx';
  assert.ok(['csv', 'xlsx'].includes(tabularFormat));
  async function importSource(kind, path, {
    modify = () => {}, invalid = false, format = tabularFormat, inspect, staleCutoff = false,
    warehouseId = warehouse, cutoffId = cutoff, stageError, missingHeader, checkAcknowledgment = false, loseCommitResponse = false,
  } = {}) {
    await openWarehousePage(path, warehouseId);
    const fixture = JSON.parse(await readFile(new URL(`../../../database/fixtures/uji/${kind}.proposed-0.1.json`, import.meta.url), 'utf8'));
    modify(fixture);
    const fieldNames = [...new Set(fixture.rows.flatMap(({ normalized }) => Object.keys(normalized)))].filter((key) => key !== missingHeader);
    const rows = [fieldNames.map((key) => ({ system_quantity: 'QTY AKHIR', available_quantity: 'QTY TERSEDIA' })[key] ?? key),
      ...fixture.rows.map(({ normalized }) => fieldNames.map((key) => normalized[key]))];
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(';')).join('\n');
    const upload = {
      name: `${kind}.${format}`,
      mimeType: { csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', json: 'application/json' }[format],
      buffer: format === 'xlsx' ? xlsx(rows, { prefixed: true }) : Buffer.from(format === 'csv' ? csv : JSON.stringify(fixture)),
    };
    if (exportDirectory) {
      const file = `${String(exportedSources.length + 1).padStart(2, '0')}-${kind}.${format}`;
      const inventory = kind === 'stock' || kind === 'count';
      await writeFile(join(exportDirectory, file), upload.buffer, { flag: 'wx', mode: 0o600 });
      exportedSources.push({
        file, kind: kind.toUpperCase(), mode: 'UJI', warehouse: warehouseId === warehouse ? 'Frontend UJI A' : 'Frontend UJI B',
        source_reference: fixture.metadata.source_reference, cutoff_id: inventory ? cutoffId : undefined,
        inventory_basis: inventory ? fixture.metadata.inventory_basis ?? {
          ...importBasis, revision: `${kind}-1`, ...(kind === 'count' ? { stock_revision: importBasis.revision } : {}),
        } : undefined,
        expected: stageError ?? (invalid ? 'INVALID' : 'COMMITTED'),
      });
    }
    await page.locator('input[type=file]').setInputFiles(upload);
    if (format !== 'json') {
      await page.getByLabel('Nomor atau rujukan berkas asal (wajib)').fill(fixture.metadata.source_reference);
      if (kind === 'stock' || kind === 'count') {
        const periodInput = page.getByLabel('Periode stok', { exact: true });
        await periodInput.selectOption(cutoffId);
        assert.match(await periodInput.locator('option:checked').innerText(), /Des 2026 · .* WIB/);
        assert.ok(!(await periodInput.innerText()).includes(cutoffId));
        await page.getByText('Pengaturan pencocokan stok', { exact: true }).click();
        await page.getByLabel('Kode kelompok pembandingan').fill(importBasis.scenario_ref);
        await page.getByLabel('Kode daftar barang yang dihitung').fill(importBasis.population_ref);
        await page.getByLabel('Tanggal dan Jam Data Berlaku (WIB)').fill('2026-12-12T14:00');
        await page.getByLabel('Versi data', { exact: true }).fill(`${kind}-1`);
        if (kind === 'count') await page.getByLabel('Versi data stok sistem').fill(importBasis.revision);
      }
    }
    const role = ['expected', 'commitment'].includes(kind) ? 'PURCHASING' : 'WAREHOUSE';
    await captureSmoke(page, role, importPlan[kind], kind, 'source-selected', warehouseId);
    const staged = waitApi('/imports', 'POST');
    await button('Unggah untuk diperiksa').click();
    const stagedResponse = await measure(`stage-${kind}-${format}`, staged);
    if (stageError) {
      assert.equal(await snippet(stagedResponse), stageError);
      assert.ok(stagedResponse.status() >= 400);
      await page.getByRole('alert').first().waitFor();
      return;
    }
    assert.equal(stagedResponse.status(), 201, await snippet(stagedResponse));
    const { batch_id: batchId } = (await stagedResponse.json()).data;
    if (['stock', 'count'].includes(kind) && format !== 'json') {
      const stored = await db.query(
        "SELECT metadata->'inventory_basis'->>'effective_at' AS effective_at FROM import_batches WHERE id = $1",
        [batchId],
      );
      assert.equal(stored.rows[0].effective_at, importBasis.effective_at.replace('Z', '.000000Z'), 'Waktu acuan WIB tersimpan sebagai UTC');
    }
    const read = waitApi(`/imports/${batchId}/preview`);
    await button('Periksa data').click();
    const previewResponse = await measure(`preview-${kind}`, read);
    assert.equal(previewResponse.status(), 200, await snippet(previewResponse));
    let { data: preview } = await previewResponse.json();
    assert.equal(preview.status, invalid ? 'INVALID' : 'VALID');
    assert.ok(preview.preview_revision_id);
    if (inspect) await inspect(preview);
    if (captureDirectory) await page.getByText('Hasil Pemeriksaan Data', { exact: true }).first().waitFor();
    await captureSmoke(page, role, importPlan[kind], kind, invalid ? 'invalid' : preview.warning_count ? 'warning' : 'valid', warehouseId);
    if (invalid) {
      assert.ok(preview.error_count > 0);
      assert.equal(await button('Simpan data simulasi').count() === 0 || await button('Simpan data simulasi').isDisabled(), true);
      return { batchId, preview };
    }
    if (checkAcknowledgment) {
      assert.ok(preview.warning_count > 100);
      await button('Simpan data simulasi').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Periksa lagi', exact: true }).waitFor();
      assert.ok(await dialog.evaluate((element) => element.contains(document.activeElement)));
      await captureSmoke(page, role, 'S-66', kind, 'warning-confirmation', warehouseId);
      await page.keyboard.press('Tab');
      assert.equal(await dialog.getByRole('button', { name: 'Simpan Unggahan', exact: true })
        .evaluate((element) => element === document.activeElement), true);
      await page.keyboard.press('Shift+Tab');
      await dialog.getByRole('button', { name: 'Periksa lagi', exact: true }).press('Enter');
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.textContent.trim() === 'Simpan data simulasi');
      const missing = await page.evaluate(async ({ batchId, fingerprint }) => {
        const csrf = decodeURIComponent(document.cookie.match(/(?:^|; *)siris_csrf=([^;]+)/)?.[1] ?? '');
        const response = await fetch(`/api/v1/imports/${batchId}/commit`, { method: 'POST',
          headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ preview_fingerprint: fingerprint }) });
        return (await response.json()).error?.code;
      }, { batchId, fingerprint: preview.fingerprint });
      assert.equal(missing, 'WARNING_ACKNOWLEDGEMENT_OPEN');
    }

    async function sendCommit() {
      const committed = waitApi(`/imports/${batchId}/commit`, 'POST');
      await button(loseCommitResponse ? 'Ulangi penyimpanan yang sama' : 'Simpan data simulasi').click();
      if (preview.warning_count > 0) await page.getByRole('dialog').getByRole('button', { name: 'Simpan Unggahan', exact: true }).click();
      return measure(`commit-${kind}`, committed);
    }
    if (staleCutoff) {
      await db.query(`UPDATE cutoff_contexts SET cutoff_time='22:30' WHERE id=$1`, [cutoff]);
      const stale = await sendCommit();
      assert.equal(stale.status(), 409, await snippet(stale));
      assert.equal(await snippet(stale), 'PREVIEW_STALE');
      await captureSmoke(page, role, 'S-72', kind, 'stale', warehouseId);
      const status = waitApi(`/imports/${batchId}/recovery`);
      await button('Periksa status unggahan').click();
      assert.equal((await status).status(), 200);
      const recovery = waitApi(`/imports/${batchId}/recovery`, 'POST');
      await button('Periksa ulang unggahan').click();
      const response = await recovery;
      assert.equal(response.status(), 200, await snippet(response));
      const { data: repaired } = await response.json();
      assert.equal(repaired.performed, true);
      assert.notEqual(repaired.preview.preview_revision_id, preview.preview_revision_id);
      preview = repaired.preview;
      await page.getByText(/Pratinjau baru tersedia/).waitFor();
    }
    let interruptedKey;
    if (loseCommitResponse) {
      const requestPath = `**/api/v1/imports/${batchId}/commit`;
      let received;
      const intercepted = new Promise((resolve) => { received = resolve; });
      await page.route(requestPath, async (route) => {
        const response = await route.fetch();
        received({ status: response.status(), key: route.request().headers()['idempotency-key'] });
        await route.abort();
      }, { times: 1 });
      await button('Simpan data simulasi').click();
      if (preview.warning_count > 0) await page.getByRole('dialog').getByRole('button', { name: 'Simpan Unggahan', exact: true }).click();
      const original = await Promise.race([intercepted, pause(8000, null, { ref: false })]);
      assert.ok(original, 'Commit reached the live API before response interruption');
      assert.equal(original.status, 200);
      interruptedKey = original.key;
      await button('Ulangi penyimpanan yang sama').waitFor();
      await captureSmoke(page, role, 'S-66', kind, 'uncertain-outcome', warehouseId);
    }
    const commitResponse = await sendCommit();
    if (loseCommitResponse) {
      assert.equal(commitResponse.request().headers()['idempotency-key'], interruptedKey);
      assert.equal((await commitResponse.json()).data.replayed, true);
    }
    assert.equal(commitResponse.status(), 200, await snippet(commitResponse));
    const request = commitResponse.request().postDataJSON();
    assert.equal(request.preview_fingerprint, preview.fingerprint);
    if (preview.warning_count > 0) assert.equal(request.warning_set_hash, preview.warning_set_hash);
    const persisted = await db.query('SELECT status,kind,row_count FROM import_batches WHERE id=$1 AND warehouse_id=$2', [batchId, warehouseId]);
    assert.deepEqual(persisted.rows, [{ status: 'COMMITTED', kind: kind.toUpperCase(), row_count: fixture.rows.length }]);
    await page.getByText(/Data simulasi tersimpan/).first().waitFor();
    await captureSmoke(page, role, importPlan[kind], kind, 'committed', warehouseId);
    return { batchId, preview, request, key: commitResponse.request().headers()['idempotency-key'] };
  }

  const expectedPath = '/inbound/import-reference';
  const commitmentPath = '/inbound/import-commitment';
  const receivingPath = '/inbound/import-receiving';
  const stockPath = '/inventory/import-stock';
  const countPath = '/inventory/import-count';
  await loginAs('PURCHASING', expectedPath);
  await openWarehousePage(expectedPath);
  await page.locator('input[type=file]').setInputFiles({ name: 'unsupported.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic') });
  await page.getByText(/Format berkas tidak didukung/).waitFor();
  assert.equal(await button('Unggah untuk diperiksa').isDisabled(), true);
  const expected = await importSource('expected', expectedPath, {
    modify(fixture) {
      fixture.rows[0].normalized.expected_quantity = '100.000000';
      fixture.rows[1].normalized.expected_quantity = '100.000000';
    },
  });
  await importSource('expected', expectedPath, {
    modify(fixture) { fixture.metadata.source_reference = 'missing-header'; },
    missingHeader: 'requested_date', stageError: 'INVALID_FILE',
  });
  await importSource('expected', expectedPath, {
    modify(fixture) { fixture.metadata.source_reference = 'duplicate-expected'; fixture.rows = [fixture.rows[0]]; },
    invalid: true,
  });
  await importSource('expected', expectedPath, {
    warehouseId: warehouseOther, checkAcknowledgment: true,
    modify(fixture) {
      fixture.metadata.source_reference = 'P11-WARNINGS';
      const sample = fixture.rows[0].normalized;
      fixture.rows = Array.from({ length: 110 }, (_, index) => ({
        row_number: index + 1, normalized: { ...sample, source_ref: `P11-WARN-${index}` },
      }));
    },
  });
  await importSource('commitment', commitmentPath, { modify(fixture) { fixture.rows = [fixture.rows[0]]; } });
  await importSource('commitment', commitmentPath, { modify(fixture) {
    fixture.metadata.source_reference = 'P11-COMMITMENT-CHANGE';
    fixture.rows = [{ ...fixture.rows[1], row_number: 1 }];
  } });
  await importSource('commitment', commitmentPath, {
    warehouseId: warehouseOther,
    modify(fixture) {
      fixture.metadata.source_reference = 'P11-LEGACY-INITIAL';
      fixture.rows = [fixture.rows[0]];
      fixture.rows[0].normalized.inbound_source_ref = 'P11-WARN-0';
    },
  });
  const unauthorized = await page.goto(origin + '/inventory/evidence');
  assert.equal(unauthorized.status(), 200);
  await page.waitForURL(/\/akses-ditolak/);
  await page.close();
  page = await browser.newPage();
  page.setDefaultTimeout(10_000);

  await loginAs('WAREHOUSE', '/inventory/reconcile');
  const periods = await browserApi('/inventory/cutoffs?warehouse_id=' + warehouse + '&limit=1');
  assert.equal(periods.status, 200);
  assert.equal(periods.data.items[0].cutoff_id, incompleteCutoff);
  assert.equal(periods.data.items[0].cutoff_date, '2026-12-13');
  const cursorOtherWarehouse = await browserApi('/inventory/cutoffs?warehouse_id=' + warehouseOther + '&limit=1&cursor=' + encodeURIComponent(periods.data.next_cursor));
  assert.equal(cursorOtherWarehouse.code, 'INVALID_CURSOR');
  const first = { inbound_source_ref: 'UJI-IN-001', event_ref: 'UJI-RCV-001',
    received_quantity: '8.000000', uom: 'KG', received_at: '2026-11-11T09:00:00+07:00', is_closing: false, closing_reference: null };
  const receiptRows = (reference, values) => (fixture) => {
    fixture.metadata.source_reference = reference;
    fixture.rows = values.map((normalized, index) => ({ row_number: index + 1, normalized }));
  };
  await importSource('receiving', receivingPath, { modify: receiptRows('P11-RECEIPT', [
    first, { ...first, inbound_source_ref: 'UJI-IN-002', event_ref: 'P11-PARTIAL-40', received_quantity: '40.000000', uom: 'L' },
  ]) });
  await openWarehousePage('/inbound/history?source_ref=UJI-IN-002');
  await page.getByText('Masih Berjalan', { exact: true }).waitFor();
  await page.getByText('Diterima sebagian', { exact: true }).waitFor();
  await page.getByText('40 L', { exact: true }).first().waitFor();
  await page.getByText('60 L', { exact: true }).waitFor();
  assert.equal(await page.getByText('Jumlah Kurang', { exact: true }).count(), 0);
  await importSource('receiving', receivingPath, { modify: receiptRows('P11-CORRECTION', [
    { ...first, event_ref: 'UJI-RCV-008-TO-010', received_quantity: '10.000000', supersedes_event_ref: first.event_ref,
      correction_event_at: '2026-11-12T09:00:00+07:00' },
  ]) });
  await openWarehousePage('/inbound/history?source_ref=UJI-IN-001');
  await page.getByText('Masih Berjalan', { exact: true }).waitFor();
  await page.getByText('10 KG', { exact: true }).first().waitFor();
  const closing = { ...first, event_ref: 'P11-CLOSE', received_at: '2026-11-14T10:00:00+07:00',
    is_closing: true, closing_reference: 'P11-CLOSE-01', received_quantity: '0.000000' };
  await importSource('receiving', receivingPath, { modify: receiptRows('P11-CLOSING', [closing]) });
  await importSource('receiving', receivingPath, { modify: receiptRows('P11-POST-FINAL', [
    { ...first, event_ref: 'P11-REJECT-POST-FINAL', received_at: '2026-11-15T09:00:00+07:00' },
  ]), invalid: true });
  await openWarehousePage('/inbound/history?source_ref=UJI-IN-001');
  await page.getByText('Jumlah Kurang', { exact: true }).waitFor();
  await page.getByText('10 KG', { exact: true }).first().waitFor();
  await page.getByText('Menggantikan UJI-RCV-001', { exact: true }).waitFor();
  await page.getByText('Belum terverifikasi', { exact: true }).waitFor();
  const expectedFacts = await db.query(
    `SELECT r.requested_date::text, array_agg(c.promised_date::text ORDER BY c.event_type DESC) AS commitments
     FROM inbound_references r JOIN commitment_events c ON c.inbound_id=r.id
     WHERE r.warehouse_id=$1 AND r.source_ref='UJI-IN-001' GROUP BY r.requested_date`, [warehouse]);
  assert.deepEqual(expectedFacts.rows, [{ requested_date: '2026-11-10', commitments: ['2026-11-11', '2026-11-13'] }]);
  await page.getByLabel('Evaluasi per tanggal (WIB)').fill('2026-11-11');
  await page.getByText('Diterima sebagian', { exact: true }).waitFor();
  await page.getByText('8 KG', { exact: true }).first().waitFor();
  assert.equal(await page.getByText('Menggantikan UJI-RCV-001', { exact: true }).count(), 0);

  const stockValues = [
    ['UJI-MAT-01', 'KG', '10.000000', '7.000000'], ['UJI-MAT-02', 'KG', '7.250000', '5.500000'],
    ['UJI-MAT-03', 'PCS', '8.000000', '8.000000'], ['UJI-MAT-04', 'L', '9.000000', '8.000000'],
  ];
  const setStock = (fixture) => {
    fixture.rows = stockValues.map(([material_code, uom, system_quantity, available_quantity], index) =>
      ({ row_number: index + 1, normalized: { material_code, uom, system_quantity, available_quantity } }));
  };
  const stock = await importSource('stock', stockPath, {
    staleCutoff: true, modify: setStock,
    async inspect(preview) {
      assert.equal(preview.normalized_rows[0].normalized.system_quantity, '10.000000');
      assert.equal(preview.normalized_rows[0].normalized.available_quantity, '7.000000');
      await page.getByText('Stok tersedia', { exact: true }).waitFor();
    },
  });
  const csvStock = await importSource('stock', stockPath, {
    format: 'csv', warehouseId: warehouseOther, cutoffId: otherCutoff, modify: setStock, loseCommitResponse: true,
    inspect(preview) {
      assert.deepEqual(preview.normalized_rows.map(({ normalized }) => normalized), stock.preview.normalized_rows.map(({ normalized }) => normalized));
    },
  });
  async function stockFacts(batchId) {
    const persisted = await db.query(`
      SELECT m.code, l.uom, l.system_quantity::text, l.available_quantity::text
      FROM stock_lines l JOIN stock_snapshots s ON s.id=l.snapshot_id JOIN materials m ON m.id=l.material_id
      WHERE s.batch_id=$1 ORDER BY m.code`, [batchId]);
    return persisted.rows;
  }
  const workbookStock = await stockFacts(stock.batchId);
  assert.equal(workbookStock.length, 4);
  assert.deepEqual(workbookStock, await stockFacts(csvStock.batchId));
  await importSource('count', countPath, {
    modify(fixture) {
      fixture.rows = [
        ['UJI-MAT-01', 'KG', true, '5.000000'], ['UJI-MAT-02', 'KG', true, '12.250000'],
        ['UJI-MAT-03', 'PCS', true, '0.000000'], ['UJI-MAT-04', 'L', false, null],
      ].map(([material_code, uom, is_counted, physical_quantity], index) =>
        ({ row_number: index + 1, normalized: { material_code, uom, is_counted, physical_quantity } }));
    },
    async inspect() {
      await page.getByRole('cell', { name: '0', exact: true }).waitFor();
      await page.getByRole('cell', { name: 'Belum dihitung', exact: true }).waitFor();
    },
  });

  await openWarehousePage('/inventory/reconcile');
  await button('Muat data stok sistem dan sesi hitung').click();
  const previewRead = waitApi('/inventory/reconciliation');
  await button('Muat pratinjau perbandingan stok').click();
  const { data: pair } = await (await measure('reconciliation-preview', previewRead)).json();
  assert.equal(pair.can_commit, true);
  assert.equal(pair.fallback, true);
  assert.equal(pair.cutoff_id, cutoff);
  await page.getByText(/Pratinjau menggunakan waktu acuan stok sebelumnya/).waitFor();
  await captureSmoke(page, 'WAREHOUSE', 'S-15', 'reconciliation', 'preview');
  await page.getByText(/Pratinjau menggunakan waktu acuan stok sebelumnya/).waitFor();
  const saved = waitApi('/inventory/reconciliations', 'POST');
  await button('Jalankan dan simpan perbandingan stok').evaluate((element) => { element.click(); element.click(); });
  await page.getByRole('dialog').getByRole('button', { name: 'Simpan hasil', exact: true }).click();
  const saveResponse = await measure('reconciliation-save', saved);
  assert.equal(saveResponse.status(), 201, await snippet(saveResponse));
  assert.deepEqual(saveResponse.request().postDataJSON(), {
    stock_snapshot_id: pair.stock_snapshot_id, count_session_id: pair.count_session_id,
    pair_fingerprint: pair.pair_fingerprint,
  });

  const { data: savedRun } = await saveResponse.json();
  const savedCount = await db.query(
    'SELECT count(*)::int AS count FROM reconciliation_runs WHERE stock_snapshot_id=$1 AND count_session_id=$2',
    [pair.stock_snapshot_id, pair.count_session_id]);
  assert.equal(savedCount.rows[0].count, 1);
  const history = waitApi(`/inventory/reconciliations/${savedRun.run_id}`);
  await page.getByRole('link', { name: 'Buka hasil perbandingan tersimpan' }).click();
  assert.equal((await history).status(), 200);
  await page.getByRole('heading', { name: /Rincian hasil perbandingan/ }).waitFor();
  await page.getByText('Hasil historis dengan revisi simulasi yang tercatat.', { exact: true }).waitFor();
  await captureSmoke(page, 'WAREHOUSE', 'S-16', 'reconciliation', 'persisted');

  await openWarehousePage('/inventory/evidence');
  const evidenceBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await page.locator('input[type=file]').setInputFiles({ name: 'uji-bukti.png', mimeType: 'image/png', buffer: evidenceBytes });
  const evidenceStarted = performance.now();
  const upload = waitApi('/evidence', 'POST');
  await button('Unggah Bukti').click();
  const uploadResponse = await measure('evidence-acceptance', upload);
  const { data: evidence } = await uploadResponse.json();
  assert.equal(uploadResponse.status(), 202);
  assert.equal(evidence.status, 'PENDING_FINALIZE');
  await page.getByText('Bukti sedang diproses', { exact: true }).first().waitFor();
  assert.equal(await button('Unduh bukti').count(), 0);
  await captureSmoke(page, 'WAREHOUSE', 'S-14', 'evidence', 'pending');
  const prematureDownload = await browserApi(`/evidence/${evidence.evidence_id}/content`);
  assert.equal(prematureDownload.code, 'EVIDENCE_NOT_READY');
  const pending = await db.query(
    'SELECT storage_state FROM evidence WHERE id=$1', [evidence.evidence_id]);
  assert.deepEqual(pending.rows, [{ storage_state: 'PENDING_FINALIZE' }]);
  await writeFile(finalizationGate, 'release');
  await page.getByText('Siap diunduh', { exact: true }).first().waitFor();
  timings.push(['evidence-202-through-ui-ready', Math.round(performance.now() - evidenceStarted)]);
  const requestDownload = waitApi(`/evidence/${evidence.evidence_id}/content`);
  const downloaded = page.waitForEvent('download');
  await button('Unduh bukti').click();
  assert.equal((await requestDownload).status(), 200);
  const path = await (await downloaded).path();
  assert.equal(sha256(await readFile(path)), sha256(evidenceBytes));
  await captureSmoke(page, 'WAREHOUSE', 'S-14', 'evidence', 'ready');
  const finalized = await db.query(
    `SELECT e.storage_state,j.attempts,j.state,e.file_hash FROM evidence e JOIN evidence_upload_jobs j ON j.id=e.id WHERE e.id=$1`,
    [evidence.evidence_id]);
  assert.deepEqual(finalized.rows, [{ storage_state: 'READY', attempts: 2, state: 'READY', file_hash: sha256(evidenceBytes) }]);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM audit_events WHERE evidence_id=$1 AND action='evidence.create' AND outcome='SUCCESS'",
    [evidence.evidence_id])).rows[0].count, 1);

  await openWarehousePage('/inventory/metrics');
  await page.getByText('Data belum cukup dihitung', { exact: true }).first().waitFor();
  const [status, code] = await page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/inventory/metrics?warehouse_id=${id}&mode=ACTUAL`);
    return [response.status, (await response.json()).error?.code];
  }, warehouse);
  assert.deepEqual([status, code], [422, 'SOURCE_NOT_AVAILABLE']);

  // The consolidated dashboard depends on v2 relations. Exercise it in
  // phase15-route-evidence.mjs with those migrations and persisted v2 fixtures.
  const distinctCount = await page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/inbound/exceptions?warehouse_id=${id}&mode=UJI&limit=1`);
    return (await response.json()).data.summary.operational_exception_count;
  }, warehouse);
  const dbFinalCount = await db.query(`SELECT count(DISTINCT i.id)::int AS total FROM inbound_references i
    JOIN receiving_events r ON r.inbound_id=i.id AND r.is_closing WHERE i.warehouse_id=$1 AND i.mode='UJI'`, [warehouse]);
  assert.equal(dbFinalCount.rows[0].total, 1);
  assert.equal(distinctCount, 2);
  await openWarehousePage('/inbound/exceptions');
  await page.getByText('Terlambat menurut penutupan pesanan', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'UJI-IN-001', exact: true }).click();
  await page.getByText('Jumlah Kurang', { exact: true }).waitFor();
  assert.ok(new URL(page.url()).searchParams.has('as_of'));

  await openWarehousePage('/inbound/notices');
  await page.getByText(/pemberitahuan sesuai filter/).waitFor();
  await page.getByLabel('Kategori').selectOption('delivery_delay');
  const filteredNotices = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/inbound/notifications' && url.searchParams.get('category') === 'delivery_delay';
  });
  await button('Muat pemberitahuan').press('Enter');
  const noticeResult = await measure('notification-filter', filteredNotices);
  assert.equal(new URL(noticeResult.url()).searchParams.get('category'), 'delivery_delay');
  await page.getByRole('link', { name: 'Riwayat UJI-IN-001' }).click();
  await page.getByText('Jumlah Kurang', { exact: true }).waitFor();

  await openWarehousePage('/inventory/metrics');
  const varianceTable = page.getByRole('table', { name: 'Ringkasan selisih stok berdasarkan satuan' });
  const kgRow = varianceTable.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'KG', exact: true }) });
  await kgRow.waitFor();
  assert.deepEqual(await kgRow.getByRole('cell').allTextContents(), ['0 KG', '10 KG', '5 KG', '5 KG', '2 dari 2']);
  await varianceTable.getByRole('cell', { name: '−8 PCS', exact: true }).waitFor();
  const persistedVariance = await db.query(
    `SELECT rl.variance::text FROM reconciliation_lines rl JOIN stock_lines sl ON sl.id=rl.stock_line_id
     WHERE rl.run_id=$1 AND sl.uom='KG' ORDER BY rl.variance`, [savedRun.run_id]);
  assert.deepEqual(persistedVariance.rows.map(({ variance }) => variance), ['-5.000000', '5.000000']);
  await page.getByText(/waktu acuan stok tanpa daftar barang yang dijadwalkan untuk dihitung/).waitFor();
  await page.getByRole('link', { name: 'Lihat hasil perbandingan', exact: true }).first().click();
  await page.getByRole('heading', { name: /Rincian hasil perbandingan/ }).waitFor();

  await openWarehousePage('/audit');
  await page.getByPlaceholder('Nomor lengkap unggahan (opsional)').fill(expected.batchId);
  const batchAudit = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/audit/events' && url.searchParams.get('batch_id') === expected.batchId;
  });
  await button('Muat ulang').click();
  assert.equal((await batchAudit).status(), 200);
  await page.getByRole('button', { name: /^Unggahan BAT-/ }).first().click();
  await page.getByText(/Unggahan Rencana pesanan/).waitFor();
  await page.getByRole('link', { name: 'UJI-IN-001', exact: true }).waitFor();
  await button('Tutup penelusuran').click();
  await page.getByPlaceholder('Nomor lengkap unggahan (opsional)').fill('');
  await page.getByLabel('Jenis data').selectOption('RUN');
  await page.getByLabel('Nomor identitas data').fill(savedRun.run_id);
  const auditList = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/audit/events' && url.searchParams.get('entity_id') === savedRun.run_id;
  });
  await button('Muat ulang').click();
  assert.equal((await auditList).status(), 200);
  const lineage = waitApi('/audit/lineage');
  await page.getByRole('button', { name: /^Hasil perbandingan RUN-/ }).first().click();
  assert.equal((await measure('run-lineage', lineage)).status(), 200);
  await page.getByRole('button', { name: /^Unggahan data stok sistem BAT-/ }).waitFor();
  await page.getByRole('button', { name: /^Unggahan hasil hitung fisik BAT-/ }).waitFor();
  await page.getByRole('link', { name: /^Bukti EV-/ }).click();
  await page.getByRole('button', { name: 'Unduh bukti', exact: true }).waitFor();

  const crossMode = await browserApi(`/inventory/reconciliations/${savedRun.run_id}?mode=ACTUAL`);
  assert.equal(crossMode.code, 'MODE_NOT_ENABLED');
  const olderPage = await browserApi(`/inbound/history?warehouse_id=${warehouse}&limit=1`);
  assert.ok(olderPage.data.next_cursor);
  const otherPage = await browserApi(`/inbound/history?warehouse_id=${warehouseOther}&limit=1&cursor=${encodeURIComponent(olderPage.data.next_cursor)}`);
  assert.equal(otherPage.code, 'INVALID_CURSOR');

  await db.query("DELETE FROM user_warehouses WHERE warehouse_id=$1 AND user_id=(SELECT id FROM users WHERE username=$2)",
    [warehouse, process.env.SIRIS_UJI_WAREHOUSE_USERNAME]);
  try {
    const deniedEvidence = await browserApi(`/evidence/${evidence.evidence_id}/content`);
    assert.equal(deniedEvidence.status, 404);
    const deniedRun = await browserApi(`/inventory/reconciliations/${savedRun.run_id}`);
    assert.equal(deniedRun.status, 404);
    const deniedReplay = await browserApi(`/imports/${stock.batchId}/commit`, { body: stock.request, key: stock.key });
    assert.ok([403, 404].includes(deniedReplay.status));
  } finally {
    await db.query("INSERT INTO user_warehouses(user_id,warehouse_id) SELECT id,$1 FROM users WHERE username=$2 ON CONFLICT DO NOTHING",
      [warehouse, process.env.SIRIS_UJI_WAREHOUSE_USERNAME]);
  }

  // Introduce a historical receipt with an incompatible unit in this disposable fixture.
  // The real import still rejects that unit, so an explicit fixture insert is required.
  const legacy = await importSource('receiving', receivingPath, {
    warehouseId: warehouseOther, invalid: true,
    modify: receiptRows('P11-LEGACY-RECEIVING', [{
      ...closing, inbound_source_ref: 'P11-WARN-0', event_ref: 'P11-LEGACY-LATE-PCS',
      received_quantity: '5.000000', uom: 'PCS',
    }]),
  });
  const legacyReceipt = await db.query(
    `INSERT INTO receiving_events(inbound_id,event_ref,received_quantity,uom,received_at,is_closing,closing_reference,source_row_id)
     SELECT ir.id,'P11-LEGACY-LATE-PCS',5,'PCS','2026-11-14T10:00:00+07:00',true,'P11-LEGACY-CLOSE',sr.id
     FROM inbound_references ir JOIN staging_rows sr ON sr.batch_id=$2 AND sr.row_number=1
     WHERE ir.warehouse_id=$1 AND ir.mode='UJI' AND ir.source_ref='P11-WARN-0'`, [warehouseOther, legacy.batchId]);
  assert.equal(legacyReceipt.rowCount, 1);
  await openWarehousePage('/inbound/exceptions', warehouseOther);
  const incomparable = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'P11-WARN-0', exact: true }) });
  const firstPage = await browserApi(`/inbound/exceptions?warehouse_id=${warehouseOther}&limit=200`);
  const affected = firstPage.data.items.find(({ source_ref }) => source_ref === 'P11-WARN-0');
  assert.equal(affected.assessment.quantity.status, 'NOT_COMPARABLE');
  assert.deepEqual(affected.final_exceptions, ['delivery delay']);
  await page.getByRole('heading', { name: /Temuan per/ }).waitFor();
  if (!await incomparable.count()) {
    const next = button('Tampilkan pesanan lainnya');
    await next.click();
  }
  await incomparable.getByText('Jumlah tidak dapat dibandingkan', { exact: true }).waitFor();
  await incomparable.getByText('Terlambat menurut penutupan pesanan', { exact: true }).waitFor();

  await importSource('stock', stockPath, {
    format: 'json',
    modify(fixture) {
      setStock(fixture);
      fixture.rows[0].normalized.system_quantity = '11.000000';
      fixture.metadata.source_reference = 'P11-STOCK-REVISION';
      fixture.metadata.inventory_basis = { ...importBasis, revision: 'stock-2', supersedes_revision: 'stock-1' };
    },
  });
  await openWarehousePage(`/inventory/history?run_id=${savedRun.run_id}&warehouse_id=${warehouse}`);
  await page.getByText(/Hasil sebelumnya. Data asal telah digantikan oleh koreksi/).waitFor();
  const historical = await browserApi(`/inventory/reconciliations/${savedRun.run_id}`);
  assert.equal(historical.data.source_revision_status, 'SUPERSEDED_SOURCE');
  assert.deepEqual(historical.data.lines.filter((row) => row.stock_uom === 'KG').map(({ variance }) => variance).sort(),
    ['-5.000000', '5.000000']);
  const metricsAfterReplacement = await browserApi(`/inventory/metrics?warehouse_id=${warehouse}`);
  assert.equal(metricsAfterReplacement.data.run_history.find(({ run_id }) => run_id === savedRun.run_id).selected_for_metrics, false);

  const warehousePage = page;
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10_000);
  await loginAs('PURCHASING', '/inbound/metrics');
  await page.getByTestId('warehouse-switcher-mobile').selectOption(warehouse);
  await page.getByText('Data waktu pengiriman fisik belum terverifikasi.', { exact: true }).first().waitFor();
  const metricCard = page.getByRole('article').filter({ hasText: 'Tepat Waktu sesuai Kebutuhan' });
  await metricCard.locator('p').filter({ hasText: /^Belum tersedia$/ }).waitFor();
  await page.getByRole('heading', { name: 'Pesanan Belum Selesai' }).waitFor();
  await go('/materials/work-orders');
  await page.getByTestId('warehouse-switcher-mobile').selectOption(warehouse);
  const nextDemand = page.getByRole('button', { name: 'Muat lainnya', exact: true });
  const demandPage = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/materials/work-orders' && Boolean(url.searchParams.get('cursor'));
  });
  await nextDemand.click();
  assert.equal((await demandPage).status(), 200);
  await page.getByRole('rowheader', { name: 'WO-P11-051', exact: true }).waitFor();
  await page.getByLabel('Nomor Perintah Kerja').fill('WO-P10-001');
  await page.getByLabel('Kode barang').fill('UJI-MAT-01');
  const demandRead = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/materials/work-orders' && url.searchParams.get('work_order_ref') === 'WO-P10-001';
  });
  await button('Terapkan filter').press('Enter');
  assert.equal((await measure('work-order-filter', demandRead)).status(), 200);
  const materialCells = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'WO-P10-001', exact: true }) });
  await materialCells.getByRole('cell', { name: '30', exact: true }).waitFor();
  await materialCells.getByRole('cell', { name: 'PCS', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
  for (const width of [768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 880 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, `overflow at ${width}px`);
  }
  const contrast = await page.getByLabel('Nomor Perintah Kerja').evaluate((input) => {
    const label = input.labels[0];
    if (!label) return null;
    function rgb(value) {
      return value.match(/[0-9.]+/g)?.map(Number) ?? [];
    }
    function luminance(channels) {
      const rgbLinear = channels.slice(0, 3).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return rgbLinear[0] * 0.2126 + rgbLinear[1] * 0.7152 + rgbLinear[2] * 0.0722;
    }
    let area = label;
    let background = rgb(getComputedStyle(area).backgroundColor);
    while (area.parentElement && background[3] === 0) {
      area = area.parentElement;
      background = rgb(getComputedStyle(area).backgroundColor);
    }
    const text = luminance(rgb(getComputedStyle(label).color));
    const behind = luminance(background);
    return (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
  });
  assert.ok(contrast >= 4.5);
  console.info('PHASE11_REPRESENTATIVE_CONTRAST', contrast.toFixed(2));
  const woActual = await browserApi(`/materials/work-orders?warehouse_id=${warehouse}&mode=ACTUAL`);
  assert.equal(woActual.code, 'SOURCE_NOT_AVAILABLE');
  await page.close();
  page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  await loginAs('PRODUCTION', '/materials/work-orders');
  await selectWarehouse();
  await page.getByRole('rowheader', { name: 'WO-P10-001', exact: true }).waitFor();
  const productionDemand = page.getByRole('row').filter({ hasText: 'WO-P10-001' });
  await productionDemand.getByRole('cell', { name: '30', exact: true }).waitFor();
  await productionDemand.getByRole('cell', { name: 'PCS', exact: true }).waitFor();
  await go('/inventory/reconcile');
  await page.waitForURL(/\/akses-ditolak/);
  await page.close();

  page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  await loginAs('MANAGEMENT', '/inventory/metrics');
  await selectWarehouse();
  await page.getByText('Hasil perbandingan sebelumnya', { exact: true }).first().waitFor();
  await openWarehousePage('/audit');
  const audit = await browserApi(`/audit/events?warehouse_id=${warehouse}&mode=UJI`);
  assert.equal(audit.status, 200);
  assert.ok(audit.data.events.every((event) => event.warehouse_id === warehouse));
  await page.getByRole('heading', { name: 'Riwayat Aktivitas', exact: true }).first().waitFor();
  await page.close();
  page = warehousePage;

  await openWarehousePage('/inventory/evidence');
  const uploadRow = page.getByRole('row').filter({ hasText: 'uji-bukti.png' });
  await uploadRow.waitFor();
  let releaseOldRead;
  let oldResponseFetched;
  let oldResponseReleased;
  const oldReadGate = new Promise((resolve) => { releaseOldRead = resolve; });
  const oldReadFromDatabase = new Promise((resolve) => { oldResponseFetched = resolve; });
  const oldReadFinished = new Promise((resolve) => { oldResponseReleased = resolve; });
  await page.route((url) => url.pathname === '/api/v1/evidence' && url.searchParams.get('warehouse_id') === warehouse, async (route) => {
    try {
      const realResponse = await route.fetch();
      oldResponseFetched(realResponse.status());
      await oldReadGate;
      await route.fulfill({ response: realResponse }).catch(() => {});
    } finally { oldResponseReleased(); }
  }, { times: 1 });
  await button('Muat ulang').click();
  const oldReadResult = await Promise.race([oldReadFromDatabase, pause(4000, null, { ref: false })]);
  try {
    assert.equal(oldReadResult, 200);
    await selectWarehouse(warehouseOther);
    await uploadRow.waitFor({ state: 'hidden' });
  } finally { releaseOldRead(); }
  await oldReadFinished;
  assert.equal(await uploadRow.count(), 0);
  await captureSmoke(page, 'WAREHOUSE', 'S-71', 'evidence', 'scope-changed', warehouseOther);
  await page.waitForLoadState('networkidle');
  const revoked = page.waitForResponse(response => response.status() === 401);
  await db.query(`UPDATE auth_sessions SET revoked_at=CURRENT_TIMESTAMP
    WHERE user_id=(SELECT id FROM users WHERE username=$1)`, [process.env.SIRIS_UJI_WAREHOUSE_USERNAME]);
  await button('Muat ulang').click();
  await revoked;
  await page.waitForURL(/\/login(?:\?|$)/, { waitUntil: 'domcontentloaded' });
  await captureSmoke(page, 'WAREHOUSE', 'S-01', 'login', 'session-revoked', warehouseOther);
  if (exportDirectory) {
    await writeFile(join(exportDirectory, 'manifest.json'), JSON.stringify(exportedSources, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await writeFile(join(exportDirectory, 'uji-bukti.png'), evidenceBytes, { flag: 'wx', mode: 0o600 });
  }
  const pgVersion = (await db.query('SHOW server_version')).rows[0].server_version;
  const dataset = (await db.query(`SELECT (SELECT count(*)::int FROM import_batches) AS batches,
      (SELECT count(*)::int FROM inbound_references) AS inbound,
      (SELECT count(*)::int FROM work_order_materials) AS wo,
      (SELECT count(*)::int FROM reconciliation_runs) AS runs`)).rows[0];
  let apiRssKiB = null;
  try {
    apiRssKiB = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(api.pid)], { encoding: 'utf8' }).trim()) || null;
  } catch {
    // Process resource sampling is optional on hosts without a compatible ps.
  }
  console.info('PHASE11_BROWSER_ENV', JSON.stringify({ pgVersion, browser: browser.version(), node: process.version, dataset, apiRssKiB }));
  console.info('PHASE11_BROWSER_OBSERVED_MS', JSON.stringify(timings));
  console.info('PHASE11_ACCEPTANCE UC-01 UC-02 UC-03 UC-04 UC-05 UC-06 UC-07 UC-08 UC-09 UC-10 UC-11 UC-12 UC-13 UC-14 UC-15 UC-16');
  console.info(`PHASE10_BROWSER_UJI_PASSED dashboard vs API/DB, linked exceptions and notices, supplier KPI and backlog, inventory I-VAR, scoped audit and lineage, evidence navigation, 390px WO, keyboard filters`);
  console.info(`PHASE9_BROWSER_UJI_PASSED auth, five imports, duplicate rejection and stale recovery, inbound correction and as_of, STOCK CSV, COUNT zero/null, cutoff fallback, fingerprint, saved detail, evidence HTTP ${uploadResponse.status()}, download, KPI null, scope reset, session expiry`);
} finally {
  if (captureDirectory) {
    await writeFile(join(captureDirectory, 'browser-results.json'), JSON.stringify(captures, null, 2) + '\n', { mode: 0o600 });
  }
  await browser?.close();
  await web?.close();
  if (api && api.exitCode === null) api.kill('SIGTERM');
  await exited;
  await db.end();
}
