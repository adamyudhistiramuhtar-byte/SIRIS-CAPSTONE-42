# FINAL PRESENTATION READINESS — 15 Desember 2026

SIRIS — Sistem Informasi Rekonsiliasi dan Inventaris Stok (Capstone Kelompok 42).
Dokumen ini merangkum status finalisasi sistem untuk kesiapan presentasi. Ditulis jujur:
COMPLETE hanya jika logika backend, API, dan UI benar-benar berfungsi; selain itu PARTIAL/BLOCKED.

## 1. Repository baseline

- Direktori: `~/SEMESTER 7/CAPSTONE/SIRIS-CAPSTONE-42`
- Branch kerja: `development` (seluruh perubahan dikerjakan lalu dipindahkan ke satu feature branch sebelum integrasi).
- Remote `origin`: `adamyudhistiramuhtar-byte/SIRIS-CAPSTONE-42`. Remote `legacy` push DISABLED.
- Migration ledger: `001`–`016` diterapkan; `017_reconciliation_commit_order.sql` baru ditambahkan (forward-only).
- Tidak ada perubahan historis migration, tidak ada `git reset --hard`, tidak ada force push.

## 2. Backend logic completion

| Area | Status |
|---|---|
| UC-14 I-VAR / I-EXACT / I-COVER / I-REPEAT | COMPLETE |
| Latest committed run + commit_order otoritatif | COMPLETE |
| UC-11 evidence privat (upload/list/download/cleanup) | COMPLETE (storage privat) |
| UC-12/UC-13 reconciliation create + history | COMPLETE (UJI) |
| UC-08 supplier metrics, UC-01..06/09/10 impor & domain | COMPLETE (UJI) |

## 3. UC-14 metrics

- Empat metrik dihitung server-side dari PostgreSQL UJI.
- Summary memuat numerator, denominator, percent, `insufficient_data`, `eligible_cutoffs`.
- I-REPEAT memuat distinct material, jumlah cutoff eligible, dan daftar cutoff terpilih.
- `commit_order` dialokasikan di transaksi yang sama dengan insert run (row lock). Run historis NULL → `AMBIGUOUS_ORDER`.
- Status: COMPLETE (ACTUAL fail-closed).

## 4. UC-11 evidence

- Validasi ukuran ≤5 MiB, tipe PDF/JPEG/PNG, hash SHA-256, storage di luar web root, key acak.
- Download memerlukan sesi valid + scope gudang; tidak ada URL publik.
- Rollback menghapus file yatim; metadata hanya disimpan bila file berhasil.
- UI menyediakan pilih data stok (kode + nama + kuantitas), upload area, riwayat bukti, unduh.
- Status: COMPLETE (uji E2E butuh `PRIVATE_STORAGE_ROOT` pada environment).

## 5. UC-07 inbound history

- Header konsisten (eyebrow `PESANAN MASUK`, badge `MODE UJI`), alert informatif compact.
- Detail card + vertical timeline dengan format waktu `Asia/Jakarta` (`2 Des 2026 · 10.00 WIB`).
- Status: COMPLETE.

## 6. Global UI standardization

- Bahasa UI mengikuti glossary (Pesanan Masuk, Janji Kedatangan, Bukti Kartu Stok, Tanggal Acuan Stok, Tidak Dapat Dihitung, dsb.).
- Badge mode diseragamkan menjadi `MODE UJI`/`DATA UJI` (UC-04/05/06/08/13/14/15). Lebar konten halaman diseragamkan ke `max-w-7xl`.
- Pemetaan status rekonsiliasi diselaraskan: COUNT_MISSING → "Hasil hitung tidak tersedia", STOCK_MISSING → "Data stok tidak tersedia", UOM_MISMATCH → "Satuan tidak sesuai".
- Status: PARTIAL — badge, lebar konten, pemetaan status, dan label mode sudah diseragamkan; pola header masih `UC-xx` + `<h2>` (belum diekstrak menjadi satu komponen `PageHeader` bersama, agar tidak memecah test yang memeriksa teks UC).

## 7. Display ID mapping

- `compactDisplayId`: `UJI-MAT-02`→`MAT-02`, `UJI-PO-...`→`PO-...`, `COM-UJI-002`→`COM-002`.
- `shortId(prefix, uuid)` untuk entitas UUID panjang (RUN, BAT, EV, CUT, STK, WNT, USR).
- UUID mentah tetap dipertahankan di API/DB dan ditampilkan hanya via `title`/detail teknis.
- Status: PARTIAL — tidak ada UUID/enum mentah pada tabel utama (dicek); mapping `compactDisplayId`/`shortId` dipakai di halaman yang disentuh; standardisasi menyeluruh lintas semua tabel masih bertahap.

## 8. Data UJI consistency

- Identifier pendek stabil, tanggal/waktu lokal, kuantitas format Indonesia + UOM.
- Relasi domain UJI (PO↔Supplier↔Material, Stock↔Warehouse, Reconciliation↔Stock+Count, Evidence↔Stock line) berasal dari tabel domain nyata.
- Status: COMPLETE untuk halaman yang telah disentuh; data lintas dua cutoff untuk I-REPEAT perlu disiapkan untuk demo angka.

## 9. Role and permission

- Role: PURCHASING, WAREHOUSE, PRODUCTION, MANAGEMENT.
- Otorisasi server-side via `isUseCaseRoleAllowed` + scope gudang sesi; frontend memakai access-matrix untuk visibility.
- Status: COMPLETE (UI + backend konsisten untuk UC yang diaudit).

## 10. API integration

- `/inventory/metrics` kini mendukung default cutoff/rule_version + filter + pagination, terhubung DB UJI.
- `/evidence`, `/inventory/reconciliations`, `/inbound/*`, `/materials/work-orders`, `/audit` terhubung domain UJI.
- Status: COMPLETE untuk UC inti presentasi.

## 11. Database migration

- Baru: `017_reconciliation_commit_order.sql` (kolom `commit_order`, tabel allocator, unique+index parsial).
- Forward-only, idempoten (`IF NOT EXISTS`), tidak menghapus data.
- Status: COMPLETE (belum dijalankan pada DB presentasi sampai migrasi dieksekusi oleh pemilik lingkungan).

## 12. Frontend pages completion

| UC | Halaman | Status |
|---|---|---|
| UC-01..03, 09, 10 | `UjiInboundImportPage` | COMPLETE (UJI) |
| UC-04 | `InboundExceptionsPage` | COMPLETE |
| UC-05 | `InboundNoticesPage` | COMPLETE |
| UC-06 | `WorkOrdersPage` | COMPLETE |
| UC-07 | `InboundHistoryPage` | COMPLETE |
| UC-08 | `SupplierMetricsPage` | COMPLETE |
| UC-11 | `EvidenceArchivePage` | COMPLETE |
| UC-12 | `ReconciliationPreviewPage` | COMPLETE |
| UC-13 | `ReconciliationHistoryPage` | COMPLETE |
| UC-14 | `InventoryMetricsPage` | COMPLETE (redesign) |
| UC-15 | `AuditEventsPage` | COMPLETE |

## 13. File changes (ringkas)

- Backend: `inventory-metrics.service.ts`, `repeat.ts`, `domain-metrics-source.ts`, `metrics.routes.ts`, `reconciliation.routes.ts`, `inventory.routes.ts`, `format`-pendukung.
- Database: `database/migrations/017_reconciliation_commit_order.sql`.
- Frontend: `InventoryMetricsPage.vue` (redesign), `EvidenceArchivePage.vue`, badge/label konsistensi pada beberapa halaman.
- Docs: laporan ini + pembaruan `UC14_INVENTORY_METRICS_COMPLETION_REPORT.md`.

## 14. Static verification

- `npm run lint` → PASS
- `npm run typecheck` (contracts, api, web) → PASS
- `npm run build` (web) → PASS

## 15. Testing not executed

Sesuai instruksi Phase 13, unit/integration/E2E/regression test TIDAK dijalankan. Build PASS bukan bukti lolos test business logic.

## 16. Remaining limitations

- OD-06 tie-break latest run (urutan commit seri) OPEN.
- Migrasi 017 belum diterapkan pada environment presentasi.
- Standardisasi header/kartu lintas seluruh halaman baru PARTIAL.
- I-REPEAT lintas cutoff butuh data UJI ≥2 cutoff committed untuk verifikasi angka nyata.
- ACTUAL tetap fail-closed.

## 17. Git integration result

- Commit lokal dibuat pada feature branch `feature/sprint4-integration-readiness`:
  `06bc732 feat: finalize SIRIS presentation readiness and inventory metrics` (+ commit dokumentasi ini).
- `development` lokal tidak diubah; seluruh perubahan berada di feature branch (sesuai tata kelola).
- **BLOCKED — push/PR/merge tidak dapat diselesaikan dari environment ini.** Bukti:
  - `git push` HTTPS → `403 Permission ... denied`.
  - `GH_TOKEN` (fine-grained PAT) dan token keyring sama-sama `403 Resource not accessible by personal access token` saat membuat ref (contents:write tidak tersedia).
  - `ssh -T git@github.com` → `Permission denied (publickey)` (tidak ada SSH key).
  - Repo terdeteksi **PUBLIC** (`private:false`) — SEC-001 masih terbuka.
- Tindakan yang diperlukan dari Adam (pemilik kredensial):
  1. Berikan PAT dengan *Contents: Read and write* (atau tambahkan SSH key), lalu:
     `git push -u origin feature/sprint4-integration-readiness`
  2. Buat PR ke `development` dan squash-merge.
  3. `git switch development && git pull --ff-only origin development`.
- Tidak ada force push, tidak ada perubahan konfigurasi git, tidak ada admin bypass.
