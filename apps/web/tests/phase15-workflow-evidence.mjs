import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

function button(page, name) {
  return page.getByRole('button', { name, exact: true });
}
async function mutate(page, path, actionName, status) {
  await button(page, actionName).click();
  const response = page.waitForResponse((res) => res.request().method() === 'POST' &&
    new URL(res.url()).pathname === '/api/v1' + path);
  await page.getByRole('dialog').getByRole('button', { name: 'Lanjutkan', exact: true }).click();
  const actual = await response;
  const body = await actual.json();
  assert.equal(actual.status(), status, [body.error?.code, body.error?.message].filter(Boolean).join(' · '));
  return body.data;
}

export async function runWorkflowEvidence({ capture, db, open, origin, wid, users, supplierCase, hashPassword }) {
  assert.ok(supplierCase, 'Kasus pemasok UJI wajib tersedia');
  const { rows: [period] } = await db.query(`
    WITH start_day AS (
      SELECT GREATEST(MAX(effective_until AT TIME ZONE 'Asia/Jakarta')::date, (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Jakarta')::date) + 1 AS first_day
      FROM supplier_kpi_policies WHERE warehouse_id = $1 AND mode = 'UJI'
    )
    SELECT first_day::text AS start, (first_day + 30)::text AS finish FROM start_day`, [wid]);
  const maker = await open(users.maker);
  const reviewer = await open(users.MANAGEMENT);
  const buyer = await open(users.PURCHASING);
  const go = (page, path) => page.goto(origin + path + '?warehouse_id=' + wid, { waitUntil: 'networkidle' });
  const recommendations = '/management/recommendations';
  const policies = '/management/kpi-policies';
  const record = (name, plan, role, route, state) => ({ name, plan, role, route, state });
  try {
    let task;
    let assignmentObservedAt;
    await capture(maker, record('task', 'S-69', 'MANAGEMENT', recommendations, 'assigned'), async () => {
      await go(maker, recommendations);
      await button(maker, 'Siapkan penugasan').click();
      await maker.getByLabel('ID kasus', { exact: true }).fill(supplierCase);
      await maker.getByLabel('ID akun Pembelian terpilih').fill(users.PURCHASING.id);
      await maker.getByLabel('Target selesai').fill(period.start + 'T15:30');
      await maker.getByLabel('Instruksi dan hasil yang diharapkan').fill('UJI — Periksa selisih kuantitas bersama pemasok.');
      task = await mutate(maker, '/recommendations', 'Buat penugasan', 201);
      assignmentObservedAt = performance.now();
      await maker.waitForURL(new RegExp(task.id));
      await maker.getByText(task.instruction, { exact: true }).first().waitFor();
      assert.equal(task.state, 'OPEN');
      assert.equal(task.assigned_to, users.PURCHASING.id);
    });
    if (task) {
      const buyerRoute = '/purchasing/recommendations/' + task.id;
      const managerRoute = recommendations + '/' + task.id;
      await capture(buyer, record('notification-task', 'S-51', 'PURCHASING', '/notifications', 'read-and-linked'), async () => {
        await go(buyer, '/notifications');
        const item = buyer.locator('main tbody tr').filter({
          has: buyer.getByRole('link', { name: 'Buka Rekomendasi tindak lanjut' })
            .and(buyer.locator(`a[href*="${buyerRoute}"]`)),
        });
        for (let attempt = 0; attempt < 24 && !(await item.isVisible()); attempt++) {
          await pause(400);
          await button(buyer, 'Muat ulang').click();
          await buyer.waitForLoadState('networkidle');
        }
        await item.getByText('Manajemen memberi penugasan tindak lanjut', { exact: true }).waitFor();
        if (!(await item.isVisible())) {
          const { rows } = await db.query(
            `SELECT o.attempts, o.completed_at IS NOT NULL AS complete, o.last_error_code,
               count(i.recipient_id) FILTER (WHERE i.recipient_id=$2)::int AS buyer_deliveries
             FROM workflow_outbox o LEFT JOIN notification_inbox i ON i.event_id=o.id
             WHERE o.recommendation_id=$1 AND o.subject_version=1 GROUP BY o.id`,
            [task.id, users.PURCHASING.id],
          );
          const projection = await buyer.evaluate(async ({ warehouse, recommendation }) => {
            const response = await fetch('/api/v1/notifications?' + new URLSearchParams({ warehouse_id: warehouse, mode: 'UJI' }));
            const inbox = (await response.json()).data;
            return {
              status: response.status,
              item: inbox?.items.find((notice) => notice.target_id === recommendation)?.message_code,
              matchingLinks: [...document.querySelectorAll('main a')].filter((link) => link.pathname.endsWith(recommendation)).length,
              visibleRows: document.querySelectorAll('main tbody tr').length,
            };
          }, { warehouse: wid, recommendation: task.id });
          assert.fail('Notifikasi penugasan belum tampil: ' + JSON.stringify({ deliveries: rows, projection }));
        }
        const observedMs = Math.round(performance.now() - assignmentObservedAt);
        const mark = buyer.waitForResponse((res) => res.request().method() === 'POST' &&
          /^\/api\/v1\/notifications\/[^/]+\/read$/.test(new URL(res.url()).pathname));
        await item.getByRole('button', { name: 'Tandai dibaca' }).click();
        const marked = await mark;
        assert.equal(marked.status(), 200);
        const { data: notice } = await marked.json();
        await item.getByText('Sudah dibaca', { exact: true }).waitFor();
        await item.getByRole('link').click();
        await buyer.waitForURL(new RegExp(task.id));
        await buyer.getByText(task.instruction, { exact: true }).first().waitFor();
        await go(buyer, '/notifications');
        await item.getByText('Sudah dibaca', { exact: true }).waitFor();
        const { rows: deliveries } = await db.query(
          `SELECT i.recipient_id, i.read_at IS NOT NULL AS is_read, n.state,
             round(extract(epoch FROM i.created_at - o.created_at) * 1000)::int AS delivery_ms
           FROM notification_inbox i JOIN workflow_outbox o ON o.id=i.event_id
           JOIN management_recommendations n ON n.id=o.recommendation_id
           WHERE i.event_id=$1 AND i.warehouse_id=$2 AND i.mode='UJI' AND n.id=$3`,
          [notice.notification_id, wid, task.id],
        );
        const own = deliveries.filter((row) => row.recipient_id === users.PURCHASING.id);
        assert.equal(own.length, 1);
        assert.equal(own[0].is_read, true);
        assert.equal(own[0].state, 'OPEN');
        assert.ok(deliveries.every((row) => row.recipient_id === users.PURCHASING.id || !row.is_read));
        assert.ok(!deliveries.some((row) => row.recipient_id === users.PRODUCTION.id));
        console.log('PHASE15_NOTIFICATION_UJI_MS', JSON.stringify({ deliveryMs: own[0].delivery_ms, observedMs }));
      });
      let proof;
      await capture(buyer, record('task', 'S-69', 'PURCHASING', buyerRoute, 'submitted'), async () => {
        await go(buyer, buyerRoute);
        await buyer.getByLabel('Alasan atau rencana tindak lanjut').fill('UJI — Siapkan bukti pemeriksaan.');
        assert.equal((await mutate(buyer, '/recommendations/' + task.id + '/actions', 'Mulai pengerjaan', 200)).state, 'IN_PROGRESS');
        await buyer.locator('input[type=file]').setInputFiles({ name: 'bukti-tugas-uji.png', mimeType: 'image/png', buffer: png });
        const uploaded = buyer.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname.endsWith('/workflow/evidence'));
        await button(buyer, 'Unggah bukti dengan akses terbatas').click();
        const upload = await uploaded;
        assert.ok([201, 202].includes(upload.status()));
        const { data: evidence } = await upload.json();
        proof = evidence.evidence_id;
        const checkbox = buyer.getByRole('checkbox', { name: /Pilih bukti-tugas-uji.png/ });
        for (let attempt = 0; attempt < 5 && !(await checkbox.isVisible()); attempt++) {
          await pause(500);
          await button(buyer, 'Muat ulang daftar bukti').click();
          await buyer.waitForLoadState('networkidle');
        }
        assert.equal(await button(buyer, 'Kirim hasil ke Manajemen').isDisabled(), true);
        await checkbox.check();
        await buyer.getByLabel('Catatan pelaksanaan dan hasil').fill('UJI — Jumlah penerimaan dan catatan pembanding disertakan.');
        const submitted = await mutate(buyer, '/recommendations/' + task.id + '/actions', 'Kirim hasil ke Manajemen', 200);
        assert.equal(submitted.state, 'AWAITING_REVIEW');
        const { rows } = await db.query('SELECT evidence_id FROM recommendation_action_evidence WHERE recommendation_id=$1', [task.id]);
        assert.ok(rows.some((row) => row.evidence_id === evidence.evidence_id));
        await buyer.getByText(/Status penugasan/).waitFor();
      });
      await capture(reviewer, record('task', 'S-69', 'MANAGEMENT', managerRoute, 'returned'), async () => {
        await go(reviewer, managerRoute);
        await reviewer.getByLabel('Alasan keputusan atau perbaikan yang diperlukan').fill('UJI — Lengkapi catatan asal dokumen.');
        const result = await mutate(reviewer, '/recommendations/' + task.id + '/actions', 'Minta perbaikan', 200);
        assert.equal(result.state, 'RETURNED');
        await reviewer.getByText(/Keputusan tersimpan/).waitFor();
      });
      await capture(buyer, record('task', 'S-69', 'PURCHASING', buyerRoute, 'resubmitted'), async () => {
        await go(buyer, buyerRoute);
        await buyer.getByText(/Lengkapi catatan asal dokumen/).first().waitFor();
        await buyer.getByLabel('Alasan atau rencana tindak lanjut').fill('UJI — Perbarui catatan asal dokumen.');
        const endpoint = '/recommendations/' + task.id + '/actions';
        assert.equal((await mutate(buyer, endpoint, 'Mulai pengerjaan', 200)).state, 'IN_PROGRESS');
        await buyer.getByRole('checkbox', { name: /Pilih bukti-tugas-uji.png/ }).check();
        await buyer.getByLabel('Catatan pelaksanaan dan hasil').fill('UJI — Asal dokumen disertakan pada catatan.');
        const result = await mutate(buyer, endpoint, 'Kirim hasil ke Manajemen', 200);
        assert.equal(result.state, 'AWAITING_REVIEW');
        const { rows } = await db.query(
          'SELECT evidence_id FROM recommendation_action_evidence WHERE recommendation_id=$1 AND version=$2',
          [task.id, result.version],
        );
        assert.deepEqual(rows, [{ evidence_id: proof }]);
      });
      await capture(reviewer, record('task', 'S-69', 'MANAGEMENT', managerRoute, 'verified'), async () => {
        await go(maker, managerRoute);
        assert.equal(await button(maker, 'Verifikasi hasil').count(), 0);
        await go(reviewer, managerRoute);
        await reviewer.getByLabel('Alasan keputusan atau perbaikan yang diperlukan').fill('UJI — Bukti hasil sesuai dengan instruksi.');
        const result = await mutate(reviewer, '/recommendations/' + task.id + '/actions', 'Verifikasi hasil', 200);
        assert.equal(result.state, 'RESOLVED');
        await reviewer.getByText(/Keputusan tersimpan/).waitFor();
        const persisted = await db.query('SELECT state,assigned_by FROM management_recommendations WHERE id=$1 AND warehouse_id=$2', [task.id, wid]);
        assert.deepEqual(persisted.rows, [{ state: 'RESOLVED', assigned_by: users.maker.id }]);
      });
    }

    let proposal;
    const reason = 'UJI — Ajukan periode pembanding untuk indikator kesesuaian jumlah.';
    const decision = 'UJI — Konfigurasi periode pembanding diverifikasi.';
    await capture(maker, record('policy', 'S-70', 'MANAGEMENT', policies, 'proposed'), async () => {
      await go(maker, policies);
      await button(maker, 'Usulkan kebijakan baru').click();
      await maker.getByLabel('Berlaku mulai').fill(period.start);
      await maker.getByLabel('Berlaku hingga').fill(period.finish);
      await maker.getByLabel('Target skor keseluruhan').fill('0.9');
      await button(maker, 'Tambah indikator').click();
      await maker.locator('form').filter({ has: button(maker, 'Ajukan konfigurasi') }).locator('select').selectOption('QUANTITY_MISMATCH_RATE');
      await maker.getByLabel('Bobot', { exact: true }).fill('1');
      await button(maker, 'Tambah kategori').click();
      await maker.getByLabel('Nama kategori').fill('EVALUASI');
      await maker.getByLabel('Skor minimum').fill('0');
      await maker.getByLabel('Skor maksimum').fill('1');
      assert.equal(await maker.getByLabel('Alasan usulan', { exact: true }).evaluate((node) => node.validity.valueMissing), true);
      await maker.getByLabel('Alasan usulan', { exact: true }).fill(reason);
      proposal = await mutate(maker, policies, 'Ajukan konfigurasi', 201);
      await go(maker, policies + '/' + proposal.id);
      await maker.getByText(reason, { exact: true }).waitFor();
      assert.equal(await button(maker, 'Setujui').count(), 0);
    });
    if (proposal) {
      const route = policies + '/' + proposal.id;
      await capture(reviewer, record('policy', 'S-70', 'MANAGEMENT', route, 'approved'), async () => {
        await go(reviewer, route);
        await reviewer.getByText(reason, { exact: true }).waitFor();
        await reviewer.getByLabel('Alasan keputusan').fill(decision);
        await mutate(reviewer, route + '/decision', 'Setujui', 200);
        await reviewer.getByText(decision, { exact: true }).waitFor();
        const { rows } = await db.query(
          `SELECT d.decision,d.checker_id AS actor_id,d.reason FROM supplier_kpi_policy_decisions d
           JOIN supplier_kpi_policies p ON (p.warehouse_id,p.mode,p.version)=(d.warehouse_id,d.mode,d.policy_version) WHERE p.id=$1`, [proposal.id]);
        assert.deepEqual(rows, [{ decision: 'APPROVED', actor_id: users.MANAGEMENT.id, reason: decision }]);
      });
    }

    const operator = await open(users['reset-only']);
    const target = await open(users['reset-target']);
    const admin = '/management/administration';
    const account = '/management/accounts/' + users['reset-target'].id;
    try {
      await capture(maker, record('account-access', 'S-61', 'MANAGEMENT', admin, 'guard'), async () => {
        await go(maker, admin);
        await maker.waitForURL(origin + '/akses-ditolak');
      });
      await capture(reviewer, record('account-directory', 'S-62', 'MANAGEMENT', admin + '/accounts', 'selected'), async () => {
        await go(reviewer, admin);
        await reviewer.getByRole('link', { name: /Kelola akun/ }).click();
        const search = reviewer.getByRole('searchbox', { name: 'Cari di daftar akun' });
        const warehouseAccount = users.WAREHOUSE;
        await search.fill(warehouseAccount.username);
        await reviewer.getByRole('button', { name: /Kelola akun/ }).click();
        await reviewer.getByRole('heading', { name: 'Akses akun' }).waitFor();
        const { rows: [warehouse] } = await db.query('SELECT name FROM warehouses WHERE id=$1', [wid]);
        await reviewer.locator('main').getByText(warehouse.name, { exact: false }).first().waitFor();
        assert.equal(await reviewer.getByText(warehouseAccount.id, { exact: true }).isVisible(), false);
        await reviewer.getByText('Izin tambahan', { exact: true }).click();
        await reviewer.getByRole('button', { name: 'Cabut izin Periksa barang rusak' }).waitFor();
        await button(reviewer, 'Kembali ke daftar').click();
        assert.equal(await search.inputValue(), warehouseAccount.username);
      });
      await capture(operator, record('account-reset', 'S-61', 'MANAGEMENT', admin, 'reset-only'), async () => {
        await go(operator, admin);
        assert.equal(await operator.getByRole('link', { name: /Kelola akun/ }).count(), 0);
        await operator.getByLabel('Rujukan akun', { exact: true }).fill(users['reset-target'].id);
        const lookup = operator.waitForResponse((res) => new URL(res.url()).pathname === '/api/v1' + account + '/reset-target');
        await button(operator, 'Periksa akun').click();
        const resolved = await lookup;
        assert.equal(resolved.status(), 200);
        const { data: source } = await resolved.json();
        assert.deepEqual(Object.keys(source).sort(), ['account_id', 'version']);
        const verifier = await hashPassword(crypto.randomUUID());
        await operator.getByLabel('Kode atur ulang kata sandi dari pengelola').fill(verifier);
        const reset = await mutate(operator, account + '/reset', 'Atur ulang kata sandi', 200);
        assert.equal(reset.version, source.version + 1);
        await operator.getByText(/Kata sandi berhasil diatur ulang/).waitFor();
        await target.reload();
        await target.waitForURL(/\/login(?:\?|$)/);
      });
    } finally {
      await Promise.all([operator, target].map((page) => page.context().close()));
    }
  } finally {
    await Promise.all([maker, reviewer, buyer].map((page) => page.context().close()));
  }
}

export async function runReportEvidence({ capture, db, open, origin, wid, users }) {
  const manager = await open(users.MANAGEMENT);
  const path = '/management/reports';
  const apiPath = '/api/v1' + path;
  try {
    await capture(manager, { role: 'MANAGEMENT', route: path, name: 'report-snapshot', state: 'exported', plan: 'S-60' }, async () => {
      await manager.goto(origin + path + '?warehouse_id=' + wid, { waitUntil: 'networkidle' });
      await manager.getByLabel('Kode pemasok', { exact: true }).fill('UJI-SUP-01');
      const previewResponse = manager.waitForResponse((res) => new URL(res.url()).pathname === apiPath + '/preview');
      await button(manager, 'Muat pratinjau').click();
      const preview = await previewResponse;
      assert.equal(preview.status(), 200);
      const { data: { report } } = await preview.json();
      assert.equal(report.warehouse_id, wid);
      assert.equal(report.mode, 'UJI');
      assert.ok(report.population.source_count > 0);
      assert.ok(report.inbound_facts.every((fact) => fact.supplier_code === 'UJI-SUP-01'));
      const snapshot = await mutate(manager, path, 'Simpan laporan', 201);
      await manager.waitForURL(new RegExp('/management/reports/' + snapshot.id));
      await manager.getByRole('heading', { name: 'Statistik Kinerja Pemasok · Laporan tersimpan' }).waitFor();
      const table = manager.getByRole('table', { name: 'Kinerja Pengiriman pada Laporan Pemasok' });
      await table.getByRole('columnheader', { name: 'Jumlah yang memenuhi kriteria dan jumlah yang dinilai' }).waitFor();
      const { rows } = await db.query('SELECT data FROM management_report_snapshots WHERE id=$1 AND warehouse_id=$2', [snapshot.id, wid]);
      assert.deepEqual(rows, [{ data: report }]);
      for (const format of ['JSON', 'CSV']) {
        const download = manager.waitForEvent('download');
        const exported = manager.waitForResponse((res) => new URL(res.url()).pathname === apiPath + '/' + snapshot.id + '/export');
        await button(manager, 'Unduh ' + format).click();
        assert.equal((await exported).status(), 200);
        const file = await download;
        assert.equal(file.suggestedFilename(), 'siris-supplier.' + format.toLowerCase());
        const content = await readFile(await file.path(), 'utf8');
        if (format === 'JSON') assert.deepEqual(JSON.parse(content), report);
        else {
          assert.ok(content.includes('"' + wid + '","UJI"'));
          assert.ok(content.includes('"UJI-SUP-01"'));
        }
      }
    });
  } finally {
    await manager.context().close();
  }
}

export async function runDamageEvidence({ capture, db, open, origin, wid, users }) {
  const reporter = await open(users.WAREHOUSE);
  const verifier = await open(users.verifier);
  const buyer = await open(users.PURCHASING);
  const manager = await open(users.MANAGEMENT);
  const inventory = 'WAREHOUSE';
  const purchasing = 'PURCHASING';
  const plan = 'S-67';
  const time = () => new Date(Date.now() + 7 * 3600 * 1000 - 250).toISOString().slice(0, 19).replace(/:00$/, '');
  const go = (page, path, extra = {}) => page.goto(origin + path + '?' + new URLSearchParams({ warehouse_id: wid, ...extra }),
    { waitUntil: 'networkidle' });
  const captureStep = (page, role, route, name, state, action) => capture(page, { role, route, name, state, plan }, action);
  const reason = 'UJI — Inspeksi jumlah, kondisi dan dokumen pengembalian.';
  const reportPath = '/damage-reports';
  const options = ['RETURN', 'SEPARATE_STORAGE', 'REPLACEMENT', 'ADDITION'];
  const stageAndCommit = (page, data) => page.evaluate(async ({ kind, wid, source, content }) => {
    const csrf = decodeURIComponent(document.cookie.match(/(?:^|; *)siris_csrf=([^;]+)/)?.[1] ?? '');
    const post = async (path, body, json = false) => {
      const response = await fetch('/api/v1' + path, { method: 'POST', body, headers: {
        'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID(), ...(json ? { 'content-type': 'application/json' } : {}),
      } });
      const datum = await response.json();
      if (!response.ok) throw new Error(datum.error?.message ?? String(response.status));
      return datum.data;
    };
    const form = new FormData();
    form.append('metadata', JSON.stringify({ kind, warehouse_id: wid, mode: 'UJI', contract_version: 'proposed-0.1',
      source_name: 'alur-kerusakan-uji.csv', source_reference: source }));
    form.append('file', new Blob([content], { type: 'text/csv' }), 'alur-kerusakan-uji.csv');
    const staged = await post('/imports', form);
    const path = '/imports/' + staged.batch_id;
    const preview = await post(path + '/validation');
    await post(path + '/commit', JSON.stringify({ preview_fingerprint: preview.fingerprint, warning_set_hash: preview.warning_set_hash }), true);
  }, { ...data, wid });
  try {
    for (const option of options) {
      let report;
      let decision;
      let track;
      const tag = option.toLowerCase();
      const reportSource = reportPath + '/new';
      await captureStep(reporter, inventory, reportSource, 'damage', tag + '-reported', async () => {
        const fixture = 'UJI-DMG-' + crypto.randomUUID().slice(0, 8);
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', dateStyle: 'short' }).format(new Date());
        await stageAndCommit(buyer, { kind: 'EXPECTED', source: fixture, content:
          'source_ref,material_code,supplier_code,uom,requested_date,expected_quantity,release_date,order_date,po_ref\n' +
          `${fixture},UJI-MAT-01,UJI-SUP-01,KG,${today},100,,${today},${fixture}\n` });
        await stageAndCommit(reporter, { kind: 'RECEIVING', source: fixture + '-R', content:
          'inbound_source_ref,event_ref,uom,received_quantity,received_at,is_closing,closing_reference\n' +
          `${fixture},RCV-${fixture},KG,100,${new Date().toISOString()},TRUE,CLS-${fixture}\n` });
        const { rows: [receipt] } = await db.query(`SELECT i.id AS inbound_id,r.id AS receipt_id FROM inbound_references i
          JOIN receiving_events r ON r.inbound_id=i.id WHERE i.warehouse_id=$1 AND i.source_ref=$2`, [wid, fixture]);
        await go(reporter, reportSource, { inbound_id: receipt.inbound_id, receipt_id: receipt.receipt_id });
        await reporter.locator('input[type=file]').setInputFiles({ name: 'bukti-barang-rusak-uji.png', mimeType: 'image/png', buffer: png });
        const uploaded = reporter.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/v1/evidence');
        await button(reporter, 'Unggah bukti').click();
        assert.equal((await uploaded).status(), 201);
        await reporter.getByLabel('Jumlah rusak').fill('1');
        await pause(1200);
        await reporter.getByLabel('Waktu kejadian').fill(time());
        await reporter.getByLabel('Kondisi fisik').fill('Kemasan bermasalah · UJI');
        await reporter.getByLabel('Alasan dan catatan').fill(reason);
        const ready = reporter.getByRole('checkbox', { name: /^Pilih / }).first();
        await ready.check();
        report = await mutate(reporter, reportPath, 'Simpan tindakan', 201);
        await reporter.waitForURL(new RegExp(report.damage_id));
        await reporter.getByRole('heading', { name: 'Riwayat laporan kerusakan' }).waitFor();
        assert.ok(report.case_id);
      });
      if (!report) continue;
      const api = reportPath + '/' + report.damage_id;
      const caseRoute = '/purchasing/supplier-cases/' + report.case_id;
      const verifyRoute = reportPath + '/verification/' + report.damage_id;
      const purchasingReport = '/purchasing' + api;
      const returnRoute = '/purchasing/returns/' + report.damage_id;

      await captureStep(buyer, purchasing, caseRoute, 'supplier-contact', tag, async () => {
        await go(buyer, caseRoute);
        const action = buyer.locator('form').filter({ has: buyer.getByRole('heading', { name: 'Tindakan Pembelian' }) }).locator('select').first();
        await action.selectOption('ASSIGN');
        await buyer.getByLabel('Alasan tindakan').fill('UJI — Tetapkan PIC Purchasing.');
        const actionPath = '/supplier-cases/' + report.case_id + '/actions';
        await mutate(buyer, actionPath, 'Simpan tindakan', 200);
        await buyer.waitForLoadState('networkidle');
        await action.selectOption('CONTACT');
        await pause(1200);
        await buyer.getByLabel('Waktu komunikasi').fill(time());
        await buyer.getByLabel('Ringkasan komunikasi').fill('UJI — Konfirmasi supplier dicatat sebagai simulasi.');
        await buyer.getByLabel('Rujukan tanggapan atau konfirmasi').fill('KONF-UJI-' + option);
        await buyer.getByLabel('Alasan tindakan').fill(reason);
        await buyer.getByRole('checkbox', { name: /^Pilih / }).first().check();
        const contacted = await mutate(buyer, actionPath, 'Simpan tindakan', 200);
        const { rows } = await db.query(
          'SELECT summary, supplier_reference FROM supplier_case_contacts WHERE case_id=$1 AND case_version=$2',
          [report.case_id, contacted.version],
        );
        assert.deepEqual(rows, [{
          summary: 'UJI — Konfirmasi supplier dicatat sebagai simulasi.',
          supplier_reference: 'KONF-UJI-' + option,
        }]);
        const history = buyer.getByRole('row').filter({ hasText: 'KONF-UJI-' + option });
        await history.getByText('Telepon · UJI — Konfirmasi supplier dicatat sebagai simulasi.', { exact: true }).waitFor();
      });

      await captureStep(buyer, purchasing, purchasingReport, 'disposition', tag, async () => {
        await go(buyer, purchasingReport);
        const form = buyer.locator('form').filter({ has: button(buyer, 'Simpan keputusan') });
        await form.locator('select').selectOption(option);
        await buyer.getByLabel('Jumlah keputusan').fill('1');
        await buyer.getByLabel('Nomor atau bukti konfirmasi pemasok').fill('KONF-UJI-' + option);
        await buyer.getByLabel('Alasan dan catatan keputusan').fill(reason);
        assert.equal(await button(buyer, 'Simpan keputusan').isDisabled(), true);
        await buyer.getByRole('checkbox', { name: /^Pilih / }).first().check();
        decision = await mutate(buyer, api + '/dispositions', 'Simpan keputusan', 201);
        assert.equal(decision.state, 'AWAITING_EXECUTION');
        await buyer.getByText(/Tindakan tersimpan/).first().waitFor();
      });
      if (!decision) continue;

      if (option === 'RETURN') {
        await captureStep(buyer, purchasing, returnRoute, 'return', 'confirmed', async () => {
          await go(buyer, returnRoute);
          await buyer.getByLabel('Nomor dokumen pengembalian di Erasoft').fill('RET-UI-FIXTURE');
          await pause(1100);
          await buyer.getByLabel('Waktu pencatatan tindakan').fill(time());
          await buyer.getByLabel('Alasan dan catatan pengembalian').fill('UJI — Referensi retur diterima.');
          await buyer.getByRole('checkbox', { name: /^Pilih / }).first().check();
          track = await mutate(buyer, api + '/return', 'Catat rujukan pengembalian resmi', 201);
          for (const step of [
            { input: 'Waktu pengiriman', action: 'Catat pengiriman ke pemasok', state: 'SENT' },
            { input: 'Waktu konfirmasi pemasok', action: 'Catat konfirmasi penerimaan dari pemasok', state: 'CONFIRMED' },
          ]) {
            await buyer.getByLabel(step.input).fill(time());
            await buyer.getByLabel('Alasan dan catatan pengembalian').fill(reason);
            await buyer.getByRole('checkbox', { name: /^Pilih / }).first().check();
            const result = await mutate(buyer, api + '/return/' + track.return_id + '/actions', step.action, 200);
            assert.equal(result.state, step.state);
            track = result;
          }
          await buyer.getByText('Menunggu pelaksanaan fisik dicatat oleh Gudang.', { exact: true }).waitFor();
        });
        if (track?.state !== 'CONFIRMED') continue;
      }

      let execution;
      await captureStep(reporter, inventory, verifyRoute, 'damage-execution', tag, async () => {
        await go(reporter, verifyRoute);
        await pause(1100);
        await reporter.getByLabel('Waktu pelaksanaan').fill(time());
        await reporter.getByLabel('Rujukan pelaksanaan').fill('PELAKSANAAN-UJI-' + option);
        await reporter.getByLabel('Kondisi fisik').fill('UJI — Pelaksanaan tercatat.');
        await reporter.getByLabel('Alasan dan catatan').fill(reason);
        await reporter.getByRole('checkbox', { name: /^Pilih / }).first().check();
        execution = await mutate(reporter, api + '/executions', 'Simpan tindakan', 201);
        await reporter.getByText('Tindakan telah tersimpan pada riwayat laporan.', { exact: true }).waitFor();
        assert.equal(await reporter.getByLabel('Hasil verifikasi').count(), 0);
      });
      if (!execution) continue;

      let verification;
      await captureStep(verifier, inventory, verifyRoute, 'damage-verification', tag, async () => {
        await go(verifier, verifyRoute);
        await verifier.getByLabel('Jumlah hasil pemeriksaan').fill('1');
        await verifier.getByLabel('Kondisi fisik').fill('UJI — Pelaksanaan sesuai catatan.');
        await verifier.getByLabel('Alasan dan catatan').fill(reason);
        await verifier.getByRole('checkbox', { name: /^Pilih / }).first().check();
        verification = await mutate(verifier, api + '/verifications', 'Simpan tindakan', 201);
        assert.equal(verification.state, 'VERIFIED');
        await verifier.getByText('Tindakan telah tersimpan pada riwayat laporan.', { exact: true }).waitFor();
        const { rows } = await db.query('SELECT outcome,verifier_id FROM damage_verifications WHERE id=$1', [verification.verification_id]);
        assert.deepEqual(rows, [{ outcome: 'VERIFIED', verifier_id: users.verifier.id }]);
      });
      if (!verification) continue;

      if (option === 'RETURN') {
        await captureStep(buyer, purchasing, returnRoute, 'return', 'closed', async () => {
          await go(buyer, returnRoute);
          // A whole-second WIB input must be later than the physical verification timestamp.
          await pause(1100);
          await buyer.getByLabel('Waktu pencatatan tindakan').fill(time());
          await buyer.getByLabel('Alasan dan catatan pengembalian').fill(reason);
          await buyer.getByRole('checkbox', { name: /^Pilih / }).first().check();
          const result = await mutate(buyer, api + '/return/' + track.return_id + '/actions', 'Tutup pengembalian terverifikasi', 200);
          assert.equal(result.state, 'CLOSED');
          await buyer.getByText(/Pengembalian sudah ditutup/).waitFor();
        });
      }

      const oversight = '/management/cases/' + report.damage_id;
      await captureStep(manager, 'MANAGEMENT', oversight, 'damage-oversight', tag, async () => {
        const response = manager.waitForResponse((res) => new URL(res.url()).pathname === '/api/v1/management' + api);
        await go(manager, oversight, { type: 'damage-report' });
        const actual = await response;
        assert.equal(actual.status(), 200);
        const { data } = await actual.json();
        assert.equal(data.report.id, report.damage_id);
        assert.ok(data.verifications.some((item) => item.id === verification.verification_id && item.outcome === 'VERIFIED'));
        assert.equal(await button(manager, 'Simpan keputusan').count(), 0);
      });
    }
  } finally {
    await Promise.all([reporter, verifier, buyer, manager].map((page) => page.context().close()));
  }
}

export async function runCorrectionEvidence({ capture, db, open, origin, wid, users }) {
  const buyer = await open(users.PURCHASING);
  const reviewer = await open(users.MANAGEMENT);
  const route = '/purchasing/corrections/new';
  const ref = 'UJI-UI-' + crypto.randomUUID().slice(0, 8);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', dateStyle: 'short' }).format(new Date());
  const header = 'source_ref,material_code,supplier_code,uom,requested_date,expected_quantity,release_date,order_date,po_ref';
  const stage = async (replacement) => buyer.evaluate(async ({ header, ref, today, wid, replacement }) => {
    const csrf = decodeURIComponent(document.cookie.match(/(?:^|; *)siris_csrf=([^;]+)/)?.[1] ?? '');
    const headers = { 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() };
    const api = async (path, post) => {
      const response = await fetch('/api/v1' + path, post);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.code ?? String(response.status));
      return result.data;
    };
    const metadata = { kind: 'EXPECTED', warehouse_id: wid, mode: 'UJI', contract_version: 'proposed-0.1',
      source_name: 'uji-koreksi.csv', source_reference: replacement ? ref + '-REVISI' : ref };
    const value = `${header}\n${ref},UJI-MAT-01,UJI-SUP-01,KG,${today},100,${replacement ? today : ''},${today},${ref}\n`;
    const form = new FormData();
    form.append('metadata', JSON.stringify(metadata));
    form.append('file', new Blob([value], { type: 'text/csv' }), 'uji-koreksi.csv');
    const batch = await api('/imports', { method: 'POST', headers, body: form });
    const path = '/imports/' + batch.batch_id;
    const preview = await api(path + '/validation', { method: 'POST', headers });
    if (!replacement) {
      await api(path + '/commit', { method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ preview_fingerprint: preview.fingerprint, warning_set_hash: preview.warning_set_hash }),
      });
    }
    return batch.batch_id;
  }, { header, ref, today, wid, replacement });
  let submitted;
  try {
    await capture(buyer, { role: 'PURCHASING', route, name: 'correction', state: 'submitted', plan: 'S-68' }, async () => {
      const basis = await stage(false);
      const replacement = await stage(true);
      const source = await db.query('SELECT source_row_id FROM inbound_references WHERE warehouse_id=$1 AND source_ref=$2', [wid, ref]);
      const query = new URLSearchParams({ warehouse_id: wid, workflow: 'COMMITTED', source_batch_id: basis,
        source_row_id: source.rows[0].source_row_id, replacement_batch_id: replacement });
      const fetched = buyer.waitForResponse((res) => new URL(res.url()).pathname.startsWith('/api/v1/corrections/sources/'));
      await buyer.goto(origin + route + '?' + query, { waitUntil: 'networkidle' });
      const original = await fetched;
      assert.equal(original.status(), 200);
      const { data: sourceData } = await original.json();
      assert.match(sourceData.expected_source_preview_fingerprint, /^[0-9a-f]{64}$/);
      await buyer.getByRole('heading', { name: 'Data Sebelum Koreksi', exact: true }).waitFor();
      await buyer.getByRole('checkbox', { name: /Saya sudah memeriksa nilai/ }).check();
      await buyer.getByLabel('Alasan Koreksi').fill('UJI — Tanggal rilis dilengkapi dari ekspor sumber pengganti.');
      submitted = await mutate(buyer, '/corrections', 'Ajukan untuk verifikasi Manajemen', 201);
      assert.equal(submitted.state, 'REQUESTED');
      await buyer.waitForURL(new RegExp(submitted.id));
    });
    if (submitted) {
      const detail = '/management/corrections/' + submitted.id;
      await capture(reviewer, { role: 'MANAGEMENT', route: detail, name: 'correction', state: 'approved', plan: 'S-68' }, async () => {
        await reviewer.goto(origin + detail + '?warehouse_id=' + wid, { waitUntil: 'networkidle' });
        await reviewer.getByLabel('Alasan keputusan').fill('UJI — Sumber pengganti valid dan nilai lama dipertahankan.');
        const acknowledgment = reviewer.getByRole('checkbox', { name: /Saya telah memeriksa/ });
        if (await acknowledgment.isVisible()) await acknowledgment.check();
        const approved = await mutate(reviewer, '/corrections/' + submitted.id + '/review', 'Setujui koreksi', 200);
        assert.equal(approved.state, 'APPLIED');
        await reviewer.getByRole('button', { name: 'Setujui koreksi', exact: true }).waitFor({ state: 'hidden' });
        const { rows } = await db.query('SELECT release_date FROM inbound_references WHERE warehouse_id=$1 AND source_ref=$2', [wid, ref]);
        assert.deepEqual(rows, [{ release_date: null }]);
      });
    }
  } finally {
    await Promise.all([buyer, reviewer].map((page) => page.context().close()));
  }
}

export async function runDiscrepancyEvidence({ capture, db, open, origin, wid, users, id }) {
  assert.ok(id, 'Kasus selisih UJI wajib tersedia');
  const owner = await open(users.WAREHOUSE);
  const reviewer = await open(users.verifier);
  const manager = await open(users.MANAGEMENT);
  const path = '/inventory/discrepancy-cases/' + id;
  const show = (page, route) => page.goto(origin + route + '?warehouse_id=' + wid, { waitUntil: 'networkidle' });
  const form = (page) => page.locator('form').filter({ has: button(page, 'Simpan tindakan') });
  async function transition(page, option, note, expected) {
    await form(page).locator('select').selectOption(option);
    await form(page).getByLabel('Alasan', { exact: true }).fill(note);
    if (option === 'SUBMIT_REVIEW') await page.getByRole('checkbox', { name: /^Pilih / }).first().check();
    const data = await mutate(page, path + '/actions', 'Simpan tindakan', 200);
    assert.equal(data.state, expected);
    await page.waitForLoadState('networkidle');
  }
  try {
    await capture(owner, { role: 'WAREHOUSE', route: path, name: 'discrepancy', state: 'review-submitted', plan: 'S-26' }, async () => {
      await show(owner, path);
      await transition(owner, 'REOPEN', 'UJI — Telusuri kembali selisih terukur.', 'INVESTIGATING');
      await transition(owner, 'START_RESOLUTION', 'UJI — Cocokkan bukti hitung dan riwayat.', 'IN_RESOLUTION');
      await transition(owner, 'SUBMIT_REVIEW', 'UJI — Bukti hitung siap diperiksa.', 'READY_FOR_REVIEW');
      assert.equal(await form(owner).count(), 0);
    });
    await capture(reviewer, { role: 'WAREHOUSE', route: path, name: 'discrepancy', state: 'resolved', plan: 'S-26' }, async () => {
      await show(reviewer, path);
      await transition(reviewer, 'RESOLVE', 'UJI — Bukti ditinjau secara independen.', 'RESOLVED');
      const { rows } = await db.query('SELECT state FROM resolution_cases WHERE id=$1 AND warehouse_id=$2', [id, wid]);
      assert.deepEqual(rows, [{ state: 'RESOLVED' }]);
    });
    const oversight = '/management/discrepancies/' + id;
    await capture(manager, { role: 'MANAGEMENT', route: oversight, name: 'discrepancy', state: 'oversight', plan: 'S-53' }, async () => {
      const pending = manager.waitForResponse((res) => res.request().method() === 'GET' &&
        new URL(res.url()).pathname === '/api/v1' + path);
      await show(manager, oversight);
      const response = await pending;
      assert.equal(response.status(), 200);
      assert.equal((await response.json()).data.state, 'RESOLVED');
      assert.equal(await button(manager, 'Simpan tindakan').count(), 0);
    });
  } finally {
    await Promise.all([owner,reviewer,manager].map((page) => page.context().close()));
  }
}
