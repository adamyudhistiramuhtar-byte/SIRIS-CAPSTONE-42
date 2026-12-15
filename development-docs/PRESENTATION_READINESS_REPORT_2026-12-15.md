# PRESENTATION READINESS REPORT — 15 Desember 2026

- **Proyek:** SIRIS — Warehouse Companion untuk PT Harina Chemicals Industry (Capstone Kelompok 42)
- **Branch aktif:** `development` (perubahan masih di working tree, belum di-commit)
- **Basis kode:** `6c56098`
- **Lingkup audit:** kesiapan presentasi pagi 15 Desember 2026 (frontend semua role, 15 use case halaman, data UJI, penamaan, identifier pendek)
- **Keputusan pengujian:** sesuai arahan, laporan ini **tidak** menjalankan regression/unit/integration/E2E. Yang dijalankan hanya `lint`, `typecheck`, dan `build` untuk memastikan kode terkompilasi.
- **Prinsip status:** fitur hanya disebut siap bila ada dukungan endpoint/backend nyata. Data **ACTUAL tidak diaktifkan**; seluruh demo memakai data **UJI**.

---

## 1. Ringkasan Eksekutif

| Aspek | Status |
| --- | --- |
| Frontend semua role | Siap tampil; 3 halaman baru (UC-05, UC-06, UC-13) menggantikan halaman generik |
| Penamaan Indonesia & identifier pendek | Selesai untuk 17 layar utama; UUID tetap di API/DB dan atribut `title` |
| Endpoint backend untuk data presentasi | Tersedia; beberapa endpoint diperluas secara aditif (backward-compatible) |
| Data UJI | Seed material/supplier/work order tersedia; data inbound/exception bergantung hasil impor UJI |
| Quality gate hari ini | `lint` PASS, `typecheck` PASS, `build` PASS |
| Blocker presentasi | Repo masih PUBLIC (SEC-001), bukti kartu stok butuh `PRIVATE_STORAGE_ROOT`, ACTUAL tetap ditutup |
| Verdict umum | **GO UNTUK PRESENTASI UJI**, dengan catatan pada §6 |

---

## 2. Perubahan yang Mempengaruhi Demo

### 2.1 Backend (aditif, tanpa mengubah skema)

| Berkas | Perubahan |
| --- | --- |
| `apps/api/src/modules/notification/inbound-notification.routes.ts` | `GET /inbound/notifications` menambahkan `source_ref`, `supplier_code`, `supplier_name`, `requested_date`, `promised_date` |
| `apps/api/src/modules/work-order/work-order.routes.ts` | `GET /materials/work-orders` menambahkan `material_name` |
| `apps/api/src/modules/exception/inbound-exception.routes.ts` | `GET /inbound/exceptions` menambahkan referensi, supplier, tanggal, kuantitas, `uom`, dan `variance` |
| `apps/api/src/modules/reconciliation/reconciliation.routes.ts` | Preview menambahkan `material_code`/`material_name`; daftar run menambahkan gudang, agregat material/selisih/review, dan status turunan; detail run memakai `material_code`/`material_name` |
| `apps/api/src/modules/evidence/evidence.routes.ts` | Endpoint baru `GET /evidence` untuk daftar bukti (scope gudang sesi, audit `evidence.read`) |
| `apps/api/src/audit/audit.repository.ts` | Menambahkan `evidence.read` ke allowlist aksi audit |

### 2.2 Frontend

| Berkas | Perubahan |
| --- | --- |
| `apps/web/src/shared/display/format.ts` (baru) | Format tanggal/jam/angka/kuantitas/byte Indonesia, `shortId`, dan peta label status/aksi/audit |
| `apps/web/src/pages/inbound/InboundNoticesPage.vue` (baru) | Halaman dedicated UC-05: ringkasan, chip kategori, filter, tabel supplier/referensi/tanggal |
| `apps/web/src/pages/materials/WorkOrdersPage.vue` (baru) | Halaman dedicated UC-06: kebutuhan material per work order |
| `apps/web/src/pages/inventory/ReconciliationHistoryPage.vue` (baru) | Halaman dedicated UC-13: riwayat run, agregat, detail per material, paginasi |
| `apps/web/src/pages/inbound/UjiInboundImportPage.vue` | Nama jenis impor, status, pesan sukses, dan riwayat memakai label Indonesia + ID pendek |
| `apps/web/src/pages/inbound/InboundHistoryPage.vue` | Label event dan kuantitas Indonesia |
| `apps/web/src/pages/inbound/InboundExceptionsPage.vue` | Ditulis ulang: supplier, tanggal, kuantitas, selisih, status final/exception, filter |
| `apps/web/src/pages/inbound/SupplierMetricsPage.vue` | Label metrik dan istilah status sumber |
| `apps/web/src/pages/inventory/InventoryMetricsPage.vue` | Ringkasan akurasi, ID pendek, kuantitas bertanda, label status |
| `apps/web/src/pages/inventory/EvidenceArchivePage.vue` | Ditulis ulang: daftar bukti dari API, ringkasan file, unggah/unduh, ID pendek |
| `apps/web/src/pages/inventory/ReconciliationPreviewPage.vue` | Kode/nama material, ID pendek, format kuantitas, salinan pratinjau vs eksekusi |
| `apps/web/src/pages/AuditEventsPage.vue` | Kolom pengguna/aktivitas/modul/hasil/referensi, label aksi, chip outcome, detail konteks |
| `apps/web/src/pages/HomePage.vue` | Pintasan per role untuk seluruh UC yang diizinkan; tidak ada lagi pintasan nonaktif |
| `apps/web/src/router/index.ts` | Route + judul baru; UC-05/06/13 memakai halaman dedicated |
| `apps/web/src/shared/access/navigation.ts` | Label menu dan judul grup baru |

---

## 3. Status Kesiapan per Use Case

Legenda: **READY** = dapat didemokan dengan data UJI; **PARTIAL** = dapat didemokan dengan prasyarat/terbatas; **BLOCKED** = tidak dapat didemokan.

| UC | Layar | Status | Bukti dukungan | Catatan presenter |
| --- | --- | --- | --- | --- |
| UC-01 | Impor Referensi Pesanan Masuk | READY | Endpoint impor EXPECTED + halaman + seed UJI | Siapkan file/contoh EXPECTED; tunjukkan staging → validasi → commit UJI |
| UC-02 | Impor Jadwal Kedatangan Supplier | READY | Endpoint COMMITMENT `INITIAL`/`CHANGE` | Tunjukkan dua event pada referensi yang sama |
| UC-03 | Impor Penerimaan Barang | READY | Endpoint RECEIVING (parsial/final) | Gunakan gudang yang sama dengan UC-02 |
| UC-04 | Keterlambatan dan Selisih Penerimaan | READY | Endpoint diperkaya + halaman dedicated | Data muncul setelah UC-01/02/03 diimpor; jika kosong, tampilkan empty state sebagai perilaku benar |
| UC-05 | Pemberitahuan Pesanan Masuk | READY | Notifikasi diturunkan deterministik dari evaluasi exception | Tidak ada persistensi (migrasi 017 tidak diadopsi); setiap muat dihitung ulang dari data domain |
| UC-06 | Kebutuhan Material Work Order | READY | `/materials/work-orders` + seed `UJI-WO-001/002` | Tunjukkan filter dan nama material; kode WO dipertahankan |
| UC-07 | Riwayat Pesanan Masuk | READY | `GET /inbound/history` + halaman | Pilih referensi yang sudah memiliki event |
| UC-08 | Kinerja Supplier | READY | `GET /inbound/metrics` dari tabel domain UJI | Metrik CANDIDATE; angka bergantung kecukupan event. Filter periode belum didukung API |
| UC-09 | Impor Saldo Stok | READY | Endpoint STOCK + fixture UJI | Tunjukkan cutoff tervalidasi dan penolakan cutoff tak dikenal |
| UC-10 | Impor Hasil Stok Opname | READY | Endpoint COUNT + fixture UJI | Gunakan cutoff yang sama dengan UC-09 untuk demo rekonsiliasi |
| UC-11 | Bukti Kartu Stok | PARTIAL | `GET /evidence`, unggah/unduh, halaman arsip | Butuh `PRIVATE_STORAGE_ROOT` yang dapat ditulis; unggah/unduh belum diverifikasi E2E pada laporan ini |
| UC-12 | Rekonsiliasi Stok | READY | Preview + pembuatan run + audit | Perlu satu snapshot (UC-09) dan satu sesi hitung (UC-10) pada cutoff yang sama |
| UC-13 | Riwayat Rekonsiliasi | READY | Daftar + detail run dengan agregat dan material | Tunjukkan perluasan detail per material dan paginasi |
| UC-14 | Akurasi Persediaan | READY | `GET /inventory/metrics` (I-VAR) per run | Hanya I-VAR; I-EXACT/I-COVER/I-REPEAT masih tertunda sesuai OD-05/D-06 |
| UC-15 | Riwayat Aktivitas Sistem | READY | `GET /audit/events` + `GET /audit/lineage` | Isi audit bertambah setelah impor/rekonsiliasi; jika kosong, lakukan satu aksi lebih dulu |

---

## 4. Kesiapan Data UJI

| Data | Nilai | Keterangan |
| --- | --- | --- |
| Material | `UJI-MAT-01`, `UJI-MAT-02`, `UJI-MAT-03` | Seed UJI |
| Supplier | `UJI-SUP-01`, `UJI-SUP-02` | Seed UJI |
| Work order | `UJI-WO-001` (WH-01, `UJI-MAT-01`, 4.0 KG), `UJI-WO-002` (WH-01, `UJI-MAT-02`, 1.5 L) | Seed UJI |
| Inbound/commitment/receiving | Dibentuk dari impor UJI | Diperlukan untuk UC-04, UC-05, UC-07, UC-08 |
| Snapshot/count | Dibentuk dari impor UJI | Diperlukan untuk UC-12/UC-13/UC-14 |
| Audit | Dibentuk dari aksi demo | Lakukan impor/rekonsiliasi sebelum membuka UC-15 |

Aturan yang dipertahankan:

- Tidak ada data ACTUAL yang ditampilkan atau ditulis.
- Mode ACTUAL tetap fail-closed; OD-06/CF-06 tetap OPEN.
- Identifier panjang (UUID/hash) tetap disimpan di API/DB; UI menampilkan bentuk pendek seperti `BAT-XXXXXX`, `RUN-XXXXXX`, `MAT-XXXXXX` dan menyediakan nilai lengkap pada `title`.

---

## 5. Urutan Demo yang Disarankan

### 5.1 Purchasing
1. Beranda → pintasan UC-01 → impor referensi EXPECTED.
2. UC-02 → impor commitment `INITIAL` lalu `CHANGE`.
3. UC-04 → tunjukkan keterlambatan/selisih.
4. UC-05 → tunjukkan pemberitahuan turunan.
5. UC-07 → telusuri riwayat event.
6. UC-08 → tunjukkan metrik supplier yang tersedia.

### 5.2 Warehouse
1. UC-09 → impor saldo stok pada cutoff UJI.
2. UC-10 → impor hasil stok opname pada cutoff yang sama.
3. UC-03 → impor penerimaan bila belum dilakukan pada alur Purchasing.
4. UC-12 → pratinjau rekonsiliasi, lalu simpan run.
5. UC-13 → buka riwayat dan rincian per material.
6. UC-14 → tunjukkan I-VAR per run.
7. UC-11 → tunjukkan arsip bukti; unggah/unduh hanya bila storage tersedia.
8. UC-15 → tunjukkan jejak audit dari aksi di atas.

### 5.3 Production
1. Beranda → UC-06 → tunjukkan kebutuhan material per work order dan filter.

### 5.4 Management
1. UC-08 → metrik supplier.
2. UC-13 → riwayat rekonsiliasi.
3. UC-14 → akurasi persediaan.

---

## 6. Blocker dan Batasan Presentasi

| ID / Area | Status | Dampak presentasi | Tindakan |
| --- | --- | --- | --- |
| SEC-001 | OPEN — CRITICAL | Repo GitHub masih PUBLIC | Jangan menampilkan URL repo/kredensial; perubahan visibility butuh otorisasi Adam |
| DB-002 | OPEN | Ownership tabel belum dipindah ke `siris_migrator` | Tidak menghalangi demo lokal; jangan mengklaim selesai |
| GOV-001 | OPEN (plan limit) | Branch protection tidak tersedia | Review + squash merge manual; tidak menghalangi demo |
| Migrasi 017 | Tidak diadopsi | UC-05 tidak menyimpan riwayat notifikasi | Akui sebagai batasan; notifikasi dihitung on-demand |
| UC-11 storage | Env-gated | Unggah/unduh bukti bisa gagal tanpa `PRIVATE_STORAGE_ROOT` | Siapkan direktori privat atau tunjukkan daftar/empty state saja |
| OD-06/CF-06 | OPEN | ACTUAL tidak boleh diaktifkan | Seluruh demo berlabel UJI |
| Metrik UC-14 | Terbatas | Hanya I-VAR | Jelaskan I-EXACT/I-COVER/I-REPEAT belum final |
| Filter periode | Belum didukung API | Metrik menampilkan sumber apa adanya | Jangan menjanjikan filter periode |
| Uji otomatis | Tidak dijalankan hari ini | Tidak ada bukti regresi baru | Sudah disepakati; jangan mengklaim PASS untuk test yang tidak dijalankan |

---

## 7. Verifikasi Teknis yang Dijalankan

| Perintah | Hasil | Waktu |
| --- | --- | --- |
| `npm run lint` | PASS (0 error, 0 warning) | 15 Desember 2026 |
| `npm run typecheck` | PASS (`@siris/contracts`, `@siris/api`, `@siris/web`) | 15 Desember 2026 |
| `npm run build` | PASS (contracts, api, web; 1.645 modul) | 15 Desember 2026 |

Tidak dijalankan sesuai keputusan lingkup: unit, integration, E2E, dan regression. Status UC di atas adalah hasil inspeksi kode/endpoint, bukan hasil test suite.

---

## 8. Status Repositori

- Branch: `development`.
- Perubahan belum di-commit dan belum di-push.
- Tidak ada commit, push, merge, PR, deployment, perubahan visibility, atau perubahan database selama penyusunan laporan ini.
- Dokumen ini adalah artefak kerja; jangan menganggapnya sebagai bukti merge atau rilis.

---

## 9. Rekomendasi Akhir

**GO untuk presentasi UJI**, dengan syarat:

1. Demo dijalankan pada environment lokal/staging yang sudah memiliki migrasi 001–016 dan seed UJI.
2. `PRIVATE_STORAGE_ROOT` disiapkan bila akan mendemokan unggah/unduh UC-11.
3. Presenter menyiapkan data lewat alur impor sebelum membuka UC-04/05/07/08/12/13/14/15.
4. Tidak menampilkan URL repo, kredensial, atau mengklaim ACTUAL.
5. Jika ada pertanyaan tentang fitur yang belum ada (notifikasi persisten, metrik lengkap, ACTUAL), jawab sebagai batasan yang tercatat, bukan sebagai fitur selesai.
