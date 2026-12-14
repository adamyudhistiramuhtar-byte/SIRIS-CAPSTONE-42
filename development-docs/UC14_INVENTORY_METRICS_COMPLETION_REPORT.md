# UC14 INVENTORY METRICS COMPLETION REPORT — 15 Desember 2026

- **Proyek:** SIRIS — Warehouse Companion untuk PT Harina Chemicals Industry (Capstone Kelompok 42)
- **Lingkup:** UC-14 Akurasi Persediaan — I-VAR, I-EXACT, I-COVER, I-REPEAT, API metrik, integrasi DB UJI, frontend dashboard.
- **Status keseluruhan:** COMPLETE untuk alur UJI end-to-end (baca-saja). ACTUAL tetap tidak diaktifkan.

---

## 1. Ringkasan

| Komponen | Status |
|---|---|
| I-VAR | DONE |
| I-EXACT | DONE |
| I-COVER | DONE |
| I-REPEAT | DONE |
| Latest committed run + commit order otoritatif | DONE |
| API `/inventory/metrics` terhubung PostgreSQL UJI | DONE |
| Pagination + filter (cutoff/search/status/page) | DONE |
| Frontend dashboard (3 kartu, tabel, nonvalid, ringkasan cutoff, riwayat) | DONE |

## 2. Definisi metrik (final)

- **I-VAR** = `physical − system` per pasangan valid. MATCHED → 0, DISCREPANCY → nonzero. Nonvalid (COUNT_MISSING, NOT_COUNTED, STOCK_MISSING, UOM_MISMATCH) tidak pernah tampil sebagai 0.
- **I-EXACT** = `matched / valid × 100`, valid = MATCHED + DISCREPANCY.
- **I-COVER** = `valid / snapshot items × 100`, snapshot items = baris tanpa STOCK_MISSING.
- **I-REPEAT** = jumlah material berbeda berstatus DISCREPANCY pada minimal dua cutoff eligible.
- Denominator nol → `insufficient_data: true` (bukan 0%).

## 3. Agregasi lintas cutoff

- I-EXACT: penjumlahan numerator MATCHED dan denominator valid dari latest run tiap cutoff, lalu rasiokan.
- I-COVER: penjumlahan valid pairs dan snapshot items dari latest run tiap cutoff.
- I-REPEAT: distinct material yang discrepancy pada ≥2 cutoff eligible.
- Setiap summary menyertakan `numerator`, `denominator`, `percent`, `insufficient_data`, dan `eligible_cutoffs`.

## 4. Latest committed run & commit order

- Migration baru `database/migrations/017_reconciliation_commit_order.sql` menambahkan kolom `reconciliation_runs.commit_order BIGINT` dan tabel allocator `reconciliation_commit_sequence`.
- `POST /inventory/reconciliations` mengalokasikan urutan di dalam transaksi yang sama dengan `INSERT reconciliation_runs`:
  `UPDATE reconciliation_commit_sequence SET last_order = last_order + 1 ... RETURNING last_order`. Row lock bertahan sampai commit/rollback → urutan unik, monotonik, dan rollback tidak menghasilkan committed run.
- `domain-metrics-source.loadRunSummariesFromDb` membaca `r.commit_order` (bukan `created_at`).
- Run historis tanpa `commit_order` tetap `NULL` → adapter menandai kelompok `AMBIGUOUS_ORDER`; tidak mengarang urutan.

## 5. API response (`GET /api/v1/inventory/metrics`)

Query: `warehouse_id` (wajib), `mode` (default UJI), `rule_version` (default `uji-engine/proposed-0.1`), `cutoff_ids` (opsional; default semua cutoff committed), `search`, `status`, `page`, `limit`.

Response `data`: `data_status`, `source_status`, `contract_status`, `warehouse_id`, `mode`, `filters`, `metric_version`, `summary` (i_exact/i_cover/i_repeat), `cutoffs` (tanggal acuan), `cutoff_groups`, `variance_items` (material, nama, tanggal acuan, stok sistem, hasil hitung, i_var, satuan, status), `excluded_items`, `run_history`, `pagination`, `open_decisions`. `meta.correlation_id` disertakan. Route hanya-baca (tidak ada write).

## 6. Frontend

`InventoryMetricsPage.vue` diredesign menjadi dashboard:
- Header: eyebrow `PERSEDIAAN`, judul `Akurasi Persediaan`, deskripsi, badge `Data UJI`.
- Filter toolbar: gudang aktif, tanggal acuan, status, cari material, terapkan/reset/muat ulang.
- Tiga kartu: Kecocokan Stok, Cakupan Data, Selisih Berulang (helper numerator/denominator + status tidak cukup data).
- Tabel Selisih Stok per Material dengan pagination server-side.
- Section collapsible Data yang Tidak Dapat Dihitung.
- Ringkasan per Tanggal Acuan dan Riwayat Proses.

## 7. Perubahan berkas

- Baru: `apps/api/src/modules/inventory-metrics/repeat.ts`.
- Baru: `database/migrations/017_reconciliation_commit_order.sql`.
- Ubah: `inventory-metrics.service.ts` (`SummaryRatio`, `eligible_cutoffs`, `buildSummary`).
- Ubah: `domain-metrics-source.ts` (`commit_order`, enriched lines, cutoff info, run history, resolve cutoffs).
- Ubah: `metrics.routes.ts` (query default, enrichment, pagination, run history).
- Ubah: `reconciliation.routes.ts` (allocator commit_order).
- Ubah: `apps/web/src/pages/inventory/InventoryMetricsPage.vue` (redesign penuh).

## 8. Remaining limitations

- Tie-break latest run ketika urutan commit seri belum ditetapkan (OD-06 OPEN).
- I-REPEAT lintas cutoff memerlukan data UJI ≥2 cutoff committed untuk verifikasi angka nyata.
- ACTUAL tidak diaktifkan (fail-closed).

## Verifikasi statis

- `npm run lint` PASS.
- `npm run typecheck` PASS.
- `npm run build` PASS.
- Test suite TIDAK dijalankan atas instruksi.
