import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { chromium } from 'playwright-core';
import { createServer as viteServer } from 'vite';
import {
  runCorrectionEvidence, runDamageEvidence, runDiscrepancyEvidence, runReportEvidence, runWorkflowEvidence,
} from './phase15-workflow-evidence.mjs';
import { hashPassword } from '../../api/dist/auth/password.js';

const migration = new URL(process.env.DATABASE_MIGRATION_URL);
const runtime = new URL(process.env.DATABASE_URL);
assert.equal(migration.hostname, '127.0.0.1');
assert.equal(migration.pathname, '/siris_ci');
assert.equal(runtime.host + runtime.pathname, migration.host + migration.pathname);
assert.equal(process.env.SIRIS_RUN_UJI_V2_TESTS, 'true');

const expectedRoutes = process.env.SIRIS_PHASE15_ROUTES
  ? JSON.parse(await readFile(process.env.SIRIS_PHASE15_ROUTES, 'utf8')).records
  : null;
const evidence = process.env.SIRIS_PHASE15_BROWSER_EVIDENCE;
assert.ok(evidence);
await mkdir(evidence, { recursive: true, mode: 0o700 });
const candidate = process.env.SIRIS_PHASE15_CANDIDATE;
assert.match(candidate, /^[a-f0-9]{64}$/);

const db = new pg.Client({ connectionString: migration.href });
await db.connect();
let server;
let api;
let apiExit;
let browser;
const results = [];
const roles = ['WAREHOUSE', 'PURCHASING', 'MANAGEMENT', 'PRODUCTION'];
const viewport = { desktop: { width: 1440, height: 900 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } };

async function port() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const number = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return number;
}

function label(role) {
  return role ?? 'AUTH';
}

try {
  const { rows: [fixture] } = await db.query(
    "SELECT id,code FROM warehouses WHERE code ~ '^V2-[a-f0-9]{8}$' ORDER BY code LIMIT 1");
  assert.ok(fixture, 'Run the real PostgreSQL v2 suite in the same disposable cluster first');
  const wid = fixture.id;
  const prefix = 'v2_' + fixture.code.slice(3) + '_';
  const users = {};
  const suffixes = ['warehouse', 'buyer', 'checker', 'production'];
  for (const [index, role] of roles.entries()) {
    const username = prefix + suffixes[index];
    const password = process.env[`SIRIS_UJI_${role}_PASSWORD`];
    const { rows: [actor] } = await db.query('UPDATE users SET password_hash=$1 WHERE username=$2 RETURNING id',
      [await hashPassword(password), username]);
    assert.ok(actor);
    await db.query('INSERT INTO user_warehouses(user_id,warehouse_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [actor.id, wid]);
    users[role] = { username, password, id: actor.id };
  }
  const managementPassword = process.env.SIRIS_UJI_MANAGEMENT_PASSWORD;
  for (const alias of ['maker', 'reset-only', 'reset-target', 'verifier']) {
    const username = prefix + alias;
    const { rows: [actor] } = await db.query('UPDATE users SET password_hash=$1 WHERE username=$2 RETURNING id',
      [await hashPassword(managementPassword), username]);
    users[alias] = { username, password: managementPassword, id: actor.id };
  }
  const grantRows = [
    ['WAREHOUSE', 'damage.verify'], ['MANAGEMENT', 'damage.oversight.read'],
    ['MANAGEMENT', 'supplier.case.verify_evaluation'], ['MANAGEMENT', 'recommendation.assign'], ['MANAGEMENT', 'kpi.config.propose'],
    ...['account.manage', 'account.reset', 'scope.manage', 'permission.manage', 'audit.admin.read'].map((permission) => ['MANAGEMENT', permission]),
  ];
  for (const [role, permission] of grantRows) {
    await db.query("INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission) VALUES($1,$2,'UJI',$3) ON CONFLICT DO NOTHING", [users[role].id, wid, permission]);
  }
  const lookup = async (query, params = [wid]) => (await db.query(query, params)).rows[0] ?? {};
  const damage = await lookup("SELECT id,inbound_id,receipt_id FROM damage_reports WHERE warehouse_id=$1 ORDER BY (state='RETURNED') DESC, id LIMIT 1");
  const order = await lookup('SELECT id FROM inbound_references WHERE warehouse_id=$1 ORDER BY created_at DESC,id LIMIT 1');
  const material = await lookup("SELECT id FROM materials WHERE code='UJI-MAT-01' AND mode='UJI'", []);
  const inventory = await lookup('SELECT id,reconciliation_line_id FROM resolution_cases WHERE warehouse_id=$1 AND reconciliation_line_id IS NOT NULL LIMIT 1');
  const recon = await lookup('SELECT r.id FROM reconciliation_runs r JOIN stock_snapshots s ON s.id=r.stock_snapshot_id JOIN import_batches b ON b.id=s.batch_id WHERE b.warehouse_id=$1 ORDER BY r.created_at DESC LIMIT 1');
  const supplier = await lookup('SELECT id FROM resolution_cases WHERE warehouse_id=$1 AND inbound_id IS NOT NULL LIMIT 1');
  const policy = await lookup('SELECT id FROM supplier_kpi_policies WHERE warehouse_id=$1 ORDER BY version DESC LIMIT 1');
  const task = await lookup('SELECT id FROM management_recommendations WHERE warehouse_id=$1 AND assigned_to=$2 LIMIT 1', [wid, users.PURCHASING.id]);
  const report = await lookup('SELECT id FROM management_report_snapshots WHERE warehouse_id=$1 LIMIT 1');
  const correction = async (role) => lookup(
    'SELECT id FROM correction_requests WHERE warehouse_id=$1 AND requested_by=$2 ORDER BY created_at DESC LIMIT 1', [wid, users[role].id]);
  const returns = await lookup('SELECT damage_report_id AS id FROM supplier_return_tracks WHERE warehouse_id=$1 LIMIT 1');
  const detailIds = {
    'warehouse-material': material.id, 'warehouse-inbound-order': order.id, 'warehouse-supplier-case': supplier.id,
    'warehouse-discrepancy': inventory.id, 'warehouse-damage-detail': damage.id, 'warehouse-damage-verification-detail': damage.id,
    'warehouse-correction-detail': (await correction('WAREHOUSE')).id,
    'purchasing-case-detail': supplier.id, 'purchasing-damage-detail': damage.id, 'purchasing-return-detail': returns.id,
    'purchasing-recommendation-detail': task.id, 'purchasing-correction-detail': (await correction('PURCHASING')).id,
    'management-discrepancies': inventory.id, 'management-kpi-policies': policy.id,
    'management-correction': (await correction('PURCHASING')).id, 'management-cases': supplier.id,
    'management-recommendations': task.id, 'management-reports': report.id,
  };
  const seededQueries = {
    'warehouse-damage-new': { warehouse_id: wid, inbound_id: damage.inbound_id, receipt_id: damage.receipt_id },
    'warehouse-discrepancy-new': { warehouse_id: wid, run_id: recon.id, line_id: inventory.reconciliation_line_id },
    'purchasing-case-new': { warehouse_id: wid, inbound_id: damage.inbound_id },
  };
  const apiPort = await port();
  const webPort = await port();
  const origin = `http://127.0.0.1:${webPort}`;
  const apiOrigin = `http://127.0.0.1:${apiPort}`;
  api = spawn(process.execPath, [fileURLToPath(new URL('../../api/dist/server.js', import.meta.url))], {
    env: { ...process.env, PORT: String(apiPort), ALLOWED_ORIGIN: origin, SIRIS_SESSION_COOKIE_SECURE: 'false' },
    stdio: 'ignore',
  });
  apiExit = once(api, 'exit');
  for (let attempt = 0; attempt < 70; attempt++) {
    if ((await fetch(apiOrigin + '/ready').catch(() => null))?.ok) break;
    if (attempt === 69) throw new Error('UJI API readiness timed out');
    await pause(100);
  }
  process.env.VITE_API_BASE_URL = '/api/v1';
  const root = fileURLToPath(new URL('..', import.meta.url));
  process.chdir(root);
  server = await viteServer({ root, server: { host: '127.0.0.1', port: webPort, strictPort: true,
    proxy: { '/api': { target: apiOrigin, changeOrigin: true } } } });
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.SIRIS_BROWSER_BIN, headless: true });

  async function capture(page, { role, route, name, state = 'loaded', size = 'desktop', plan }, action) {
    const responses = [];
    let clientErrors = 0;
    const sizeInPixels = page.viewportSize();
    const onResponse = (res) => {
      const path = new URL(res.url()).pathname;
      if (path.startsWith('/api/v1/')) responses.push({ method: res.request().method(), path, status: res.status() });
    };
    const onError = () => clientErrors++;
    page.on('response', onResponse);
    page.on('pageerror', onError);
    const result = { id: `UJI-BR-${String(results.length + 1).padStart(3, '0')}`,
      role: label(role), route, name, state, size, plan, width: sizeInPixels.width, height: sizeInPixels.height, warehouse: role ? fixture.code : null, candidate,
      timestamp: new Date().toISOString(), responses };
    try {
      if (action) await action();
      else {
        await page.goto(origin + route, { waitUntil: 'networkidle' });
        const expected = new URL(origin + route);
        assert.equal(new URL(page.url()).pathname, expected.pathname);
      }
      const heading = page.getByRole('heading', { level: 1 }).first();
      await heading.waitFor({ timeout: 5000 });
      result.heading = await heading.innerText();
      const dimensions = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(dimensions[0] <= dimensions[1] + 1, `Page overflow ${dimensions.join('/')}`);
      const operationalText = await page.locator('main').allInnerTexts();
      const technicalCode = /\b(?:OTD[-_]R|OTD[-_]C|I[-_](?:COVER|REPEAT|VAR|EXACT)|S[-_](?:LEAD|FILL|CHANGE)|QUANTITY_MISMATCH_RATE|DEFECT_RATE|SUPERSEDED_SOURCE|NOT_COMPARABLE|OUTSIDE_LIFECYCLE|NO_COMPLETE_PAIR|IDEMPOTENCY_CONFLICT|PREVIEW_STALE|FR-50|OD-06|SRC-09|CF-06|expected_quantity|UC-\d{2})\b/;
      assert.doesNotMatch(operationalText.join('\n'), technicalCode);
      assert.equal(clientErrors, 0, 'Unhandled frontend exceptions');
      const unexpected = action ? [] : responses.filter(({ status }) => status >= 500 || [400, 401, 403].includes(status));
      assert.deepEqual(unexpected.filter(({ path, status }) => !(route === '/login' && !role && path.endsWith('/auth/session') && status === 401))
        .map(({ path, status }) => [path, status]), []);
      result.structure = await page.evaluate(() => ({
        tables: document.querySelectorAll('main table').length,
        columnHeaders: document.querySelectorAll('main th[scope=col]').length,
        rowHeaders: document.querySelectorAll('main th[scope=row]').length,
      }));
      result.filename = `${result.role}_${name}_${state}_${size}.png`;
      await page.screenshot({
        path: join(evidence, result.filename), fullPage: true, animations: 'disabled',
        mask: [page.locator('#username, input[type=password]')],
      });
      result.status = 'PASS';
    } catch (cause) {
      result.status = 'FAIL';
      result.error = String(cause.message).split('\n').slice(0, 6).join('\n');
    } finally {
      page.off('response', onResponse);
      page.off('pageerror', onError);
      results.push(result);
    }
  }

  if (process.env.SIRIS_PHASE15_WORKFLOWS_ONLY !== 'true') {
    const anonymous = await browser.newPage({ viewport: viewport.desktop });
    await capture(anonymous, { route: '/login', name: 'login', state: 'form', plan: 'S-01' });
    await capture(anonymous, { route: '/login', name: 'login', state: 'invalid', plan: 'S-01' }, async () => {
      await anonymous.locator('#username').fill('uji-invalid-confirmed');
      await anonymous.locator('#password').fill('invalid-synthetic-fixture');
      const response = anonymous.waitForResponse((res) => res.url().endsWith('/auth/login'));
      await anonymous.getByRole('button', { name: 'Masuk ke Aplikasi' }).click();
      assert.equal((await response).status(), 401);
      await anonymous.getByRole('alert').first().waitFor();
      await anonymous.locator('#password').fill('');
    });
    await anonymous.close();

    for (const role of roles) {
      const context = await browser.newContext({ viewport: viewport.desktop });
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      await capture(page, { role, route: '/', name: 'home', state: 'login', plan: 'S-02' }, async () => {
        await page.goto(origin + '/login');
        await page.locator('#username').fill(users[role].username);
        await page.locator('#password').fill(users[role].password);
        const signed = page.waitForResponse((res) => res.url().endsWith('/auth/login'));
        await page.getByRole('button', { name: 'Masuk ke Aplikasi' }).click();
        assert.equal((await signed).status(), 200);
        await page.waitForURL(origin + '/');
        await page.waitForLoadState('networkidle');
        const scope = page.getByTestId('warehouse-switcher');
        if (await scope.isVisible()) await scope.selectOption(wid);
        await page.getByRole('heading', { name: 'Periode dan Pembaruan Data' }).waitFor();
        await page.waitForLoadState('networkidle');
        const dashboardStatus = await page.evaluate(async (warehouse) => {
          const res = await fetch('/api/v1/dashboard?' + new URLSearchParams({ warehouse_id: warehouse, mode: 'UJI' }));
          return (await res.json()).data;
        }, wid);
        assert.equal(dashboardStatus.warehouse_id, wid);
        assert.equal(dashboardStatus.role, role);
        await page.getByText('Periode yang ditampilkan', { exact: true }).waitFor();
        if (role === 'PRODUCTION') {
          assert.ok(dashboardStatus.work_orders);
          assert.equal(dashboardStatus.supplier, undefined);
          await page.getByRole('heading', { name: 'Data Kebutuhan Bahan Produksi', exact: true }).waitFor();
        } else {
          const displayed = page.locator('dt').filter({ hasText: /^Pesanan pada periode ini$/ }).locator('xpath=following-sibling::dd');
          assert.equal(await displayed.innerText(), String(dashboardStatus.inbound.source_count));
        }
      });
      const routes = await page.evaluate(async () => {
        const { router } = await import('/src/router/index.ts');
        const { canRenderRoute } = await import('/src/router/access-guard.ts');
        const { sessionStore } = await import('/src/shared/session/session-context.ts');
        return router.getRoutes().filter((record) => record.name && record.name !== 'login'
          && !record.aliasOf && canRenderRoute(record, sessionStore))
          .map(({ name, path }) => ({ name, path }));
      });
      assert.ok(routes.length > 1 && routes.some(({ name }) => name === 'home'));
      if (expectedRoutes) {
        const keys = (list) => list.map(({ name, path }) => name + ' ' + path).sort();
        assert.deepEqual(keys(routes), keys(expectedRoutes.filter((record) => record.roles.includes(role))), role);
      }
      for (const record of routes.filter((record) => record.name !== 'home')) {
        const optional = record.path.endsWith(':id?');
        const dynamic = record.path.endsWith(':id') || optional;
        const filtered = seededQueries[record.name];
        const query = filtered ? '?' + new URLSearchParams(Object.entries(filtered).filter(([, value]) => value)) : '';
        if (!dynamic || optional) {
          const path = record.name === 'not-found' ? '/uji-halaman-tidak-dikenal' : record.path.replace(/\/?:id\?$/, '');
          await capture(page, { role, route: path + query, name: record.name, state: optional ? 'list' : 'loaded' });
        }
        if (dynamic && detailIds[record.name]) {
          await capture(page, { role, route: record.path.replace(/:id\??$/, detailIds[record.name]), name: record.name, state: 'detail' });
        } else if (dynamic) {
          results.push({ role, route: record.path, name: record.name, state: 'detail', candidate, status: 'BLOCKED', error: 'No eligible persisted fixture ID' });
        }
      }
      if (role === 'MANAGEMENT' && damage.id) {
        await capture(page, { role, route: `/management/cases/${damage.id}?type=damage-report&warehouse_id=${wid}`,
          name: 'management-damage-oversight', state: 'detail' });
      }
      const denied = role === 'WAREHOUSE' ? '/inbound/import-reference' : '/inventory/import-stock';
      await capture(page, { role, route: '/akses-ditolak', name: 'forbidden', state: 'guard', plan: 'S-03' }, async () => {
        await page.goto(origin + denied, { waitUntil: 'networkidle' });
        assert.equal(new URL(page.url()).pathname, '/akses-ditolak');
      });
      for (const size of ['tablet', 'mobile']) {
        await page.setViewportSize(viewport[size]);
        await capture(page, { role, route: '/', name: 'home', size, plan: 'S-02' });
        if (size === 'mobile') {
          await capture(page, { role, route: '/', name: 'navigation', state: 'drawer', size, plan: 'S-65' }, async () => {
            await page.getByRole('button', { name: 'Buka navigasi' }).click();
            const drawer = page.getByRole('dialog', { name: 'Navigasi utama' });
            await drawer.waitFor();
            assert.equal(await page.getByRole('button', { name: 'Tutup navigasi' }).evaluate((node) => node === document.activeElement), true);
          });
          await page.keyboard.press('Escape');
        }
      }
      const priorityPath = {
        WAREHOUSE: ['/inventory/reconcile', '/inbound/import-receiving'],
        PURCHASING: ['/inbound/import-reference', '/purchasing/recommendations'],
        MANAGEMENT: ['/management/kpi-policies', '/management/administration'],
        PRODUCTION: ['/materials/work-orders'],
      }[role];
      for (const path of priorityPath) {
        const name = routes.find((record) => record.path === path || record.path === path + '/:id?').name;
        for (const size of ['tablet', 'mobile']) {
          await page.setViewportSize(viewport[size]);
          await capture(page, { role, route: path, name, state: 'reflow', size });
        }
      }
      await capture(page, { role, route: '/login', name: 'login', state: 'logout', size: 'mobile', plan: 'S-01' }, async () => {
        await page.getByRole('button', { name: 'Menu pengguna' }).click();
        const signout = page.waitForResponse((res) => res.url().endsWith('/auth/logout'));
        await page.getByRole('button', { name: 'Keluar dari sesi' }).click();
        assert.equal((await signout).status(), 204);
        await page.waitForURL(origin + '/login');
      });
      await context.close();
    }
  }

  async function open(user) {
    const page = await browser.newPage({ viewport: viewport.desktop });
    page.setDefaultTimeout(7000);
    await page.goto(origin + '/login', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.locator('#username').fill(user.username);
    await page.locator('#password').fill(user.password);
    await page.getByRole('button', { name: 'Masuk ke Aplikasi' }).click();
    await page.waitForURL(origin + '/');
    await page.waitForLoadState('networkidle');
    const switcher = page.getByTestId('warehouse-switcher');
    if (await switcher.isVisible()) await switcher.selectOption(wid);
    return page;
  }
  await runWorkflowEvidence({ capture, db, open, origin, wid, users, supplierCase: supplier.id, hashPassword });
  await runCorrectionEvidence({ capture, db, open, origin, wid, users });
  await runDamageEvidence({ capture, db, open, origin, wid, users });
  await runDiscrepancyEvidence({ capture, db, open, origin, wid, users, id: inventory.id });
  await runReportEvidence({ capture, db, open, origin, wid, users });
} finally {
  await writeFile(join(evidence, 'browser-results.json'), JSON.stringify(results, null, 2) + '\n', { mode: 0o600 });
  if (browser) await browser.close();
  if (server) await server.close();
  if (api) { api.kill('SIGTERM'); await apiExit; }
  await db.end();
}
const passed = results.filter((entry) => entry.status === 'PASS').length;
console.log(JSON.stringify({ scenarios: results.length, passed, failedOrBlocked: results.length - passed }));
if (results.some((entry) => entry.status !== 'PASS')) process.exitCode = 1;
