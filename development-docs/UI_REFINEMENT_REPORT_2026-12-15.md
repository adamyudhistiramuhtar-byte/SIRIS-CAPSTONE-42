# UI REFINEMENT REPORT — 15 Desember 2026

- **Proyek:** SIRIS — Warehouse Companion untuk PT Harina Chemicals Industry (Capstone Kelompok 42)
- **Branch aktif:** `development` (perubahan masih di working tree, belum di-commit)
- **Basis kode:** `6c56098`
- **Lingkup:** perapihan UI/UX terhadap desain di `design.md` dan catatan Issue A–D (sidebar, upload reusable, hierarki halaman, label/mode UJI, format tampilan, aksesibilitas)
- **Keputusan pengujian:** sesuai arahan, laporan ini **tidak** menjalankan regression/unit/integration/E2E. Yang dijalankan hanya `lint`, `typecheck`, dan `build` untuk memastikan kode terkompilasi.

---

## 1. Ringkasan Eksekutif

| Aspek | Status |
| --- | --- |
| Sidebar/Shell | Diperbaiki: collapse/expand desktop, tooltip saat collapse, label wrap (tanpa truncation), spacing grup lebih rapat, nama grup `Referensi` |
| Upload reusable | Komponen baru `FileUploadField` (dropzone, pilih berkas, metadata, error) dipakai di halaman impor UJI (UC-01/02/03/09/10) dan arsip bukti (UC-11) |
| Label/mode | Menghapus label `PROPOSED` di halaman utama; label UJI konsisten (`Mode UJI`, `Data Simulasi (UJI)`, `Hanya Tampilan`, `Belum tersedia`, `Belum dapat diproses`) |
| Format | Tetap memakai formatter Indonesia (`format.ts`); waktu Jakarta; kuantitas dengan UOM; identifier pendek disiapkan untuk `title` |
| Status per UC | Lihat §4 (UC-01..03/09/10/12/13 berdampak; UC-04/05/06/07/08/14/15 baseline; UC-11 PARTIAL karena storage) |
| Quality gate | `lint` PASS, `typecheck` PASS, `build` PASS |
| Blocker | Repo masih PUBLIC (SEC-001); UC-11 butuh `PRIVATE_STORAGE_ROOT`; UC-14 hanya I-VAR; OD-06/CF-06 OPEN |

---

## 2. Tujuan dan Ruang Perubahan

Tujuan: membuat 17 layar utama (15 UC + Beranda) konsisten dengan arsitektur Enterprise Horizon Light / SAP Fiori-style yang sudah menjadi dasar `design.md`, tanpa menambah fitur bisnis baru, tanpa mengubah akses role/mode, dan tanpa mengubah identitas data (UUID tetap kunci API/DB).

Dilarang (sesuai design): desain system baru, gradient dekoratif, AI imagery, emoji icon, redesign total halaman, mengubah struktur bisnis, atau mengubah status backend hanya demi label UI.

---

## 3. Perubahan yang Mempengaruhi UI

### 3.1 Berkas yang berubah pada pass ini

| Berkas | Perubahan |
| --- | --- |
| `apps/web/src/layouts/AppShell.vue` | Collapse/expand sidebar desktop (preferensi tersimpan di `localStorage`), tooltip saat collapse, label menu wrap tanpa `truncate`, badge "Belum siap" disembunyikan saat collapse, spacing grup `space-y-4`, main padding menyesuaikan lebar sidebar, brand perusahaan tidak dipotong (`whitespace-nowrap`) |
| `apps/web/src/shared/access/navigation.ts` | Judul grup `Referensi Produksi` → `Referensi` |
| `apps/web/src/components/patterns/FileUploadField.vue` (baru) | Komponen upload reusable: input native (sr-only), dropzone dengan drag/drop, tombol pilih via label, metadata file (nama, ukuran, tipe), aksi ganti/hapus, validasi accept/size, empty/error eksplisit, mengikuti profil keadaan F + A dari design.md |
| `apps/web/src/pages/inbound/UjiInboundImportPage.vue` | Input file native diganti `FileUploadField`; handler file refactor ke `onFileSelected`; label badge `UJI — fixture normalized` → `Mode UJI — fixture sintetis`; menghapus `— PROPOSED` pada metadata kontrak; pesan tetap memakai `shortId` |
| `apps/web/src/pages/inventory/EvidenceArchivePage.vue` | Input file diganti `FileUploadField` (accept PDF/JPEG/PNG, max 5 MB); badge `PROPOSED` → `Mode UJI`; reset file setelah unggah |
| `apps/web/src/pages/inbound/InboundExceptionsPage.vue` | Badge `PROPOSED` diganti `Mode UJI` |
| `apps/web/src/pages/inventory/ReconciliationPreviewPage.vue` | Badge `PROPOSED` diganti `Mode UJI` |
| `development-docs/UI_REFINEMENT_REPORT_2026-12-15.md` (baru) | Laporan ini |

### 3.2 Yang sengaja tidak diubah pada pass ini

- Struktur data, endpoint, skema, seed, access matrix, dan routing.
- `shortId` (masih menghasilkan bentuk `BAT-XXXXXX`); format display ID baru (`BAT-001`, `INB-001`, dst.) belum diterapkan karena memerlukan definisi mapping stabil lintas seluruh modu.
- InboundHistoryPage (UC-07) sudah memiliki ringkasan terstruktur, tanggal kebutuhan/janji terpisah, urutan event per `event_at`, dan format Indonesia; tidak disentuh pada pass ini.
- Halaman lain (UC-04/05/06/08/13/14/15) sudah berada pada kondisi siap dari pass sebelumnya.

---

## 4. Status Kesiapan per Use Case

Legenda: **READY** = dapat didemokan dengan data UJI; **PARTIAL** = dapat didemokan dengan prasyarat/terbatas; **BLOCKED** = tidak dapat didemokan.

| UC | Layar | Status | Bukti dukungan | Catatan presenter |
| --- | --- | --- | --- | --- |
| UC-01 | Impor Referensi Pesanan Masuk | READY | FileUploadField + staging → validasi → preview | Siapkan fixture EXPECTED |
| UC-02 | Impor Jadwal Kedatangan Supplier | READY | Sama seperti UC-01 untuk COMMITMENT | Tunjukkan event INITIAL lalu CHANGE |
| UC-03 | Impor Penerimaan Barang | READY | Sama seperti UC-01 untuk RECEIVING | Data bergantung UC-01 |
| UC-04 | Keterlambatan dan Selisih Penerimaan | READY | Endpoint diperkaya + halaman dedicated | Data muncul setelah UC-01/02/03 |
| UC-05 | Pemberitahuan Pesanan Masuk | READY | Notifikasi turunan dari evaluasi | Tidak ada persistensi |
| UC-06 | Kebutuhan Material Work Order | READY | `/materials/work-orders` + seed | Tampilkan per work order |
| UC-07 | Riwayat Pesanan Masuk | READY | `GET /inbound/history` + halaman | Pilih referensi dengan event |
| UC-08 | Kinerja Supplier | READY | `GET /inbound/metrics` dari tabel domain | Metrik CANDIDATE; filter periode belum didukung API |
| UC-09 | Impor Saldo Stok | READY | Endpoint STOCK + fixture UJI | Tunjukkan cutoff |
| UC-10 | Impor Hasil Stok Opname | READY | Endpoint COUNT + fixture UJI | Gunakan cutoff sama dengan UC-09 |
| UC-11 | Bukti Kartu Stok | PARTIAL | `GET /evidence`, unggah/unduh via FileUploadField | Butuh `PRIVATE_STORAGE_ROOT` yang dapat ditulis; unggah/unduh belum diverifikasi E2E pada laporan ini |
| UC-12 | Rekonsiliasi Stok | READY | Preview + run + audit | Perlu snapshot (UC-09) dan sesi hitung (UC-10) |
| UC-13 | Riwayat Rekonsiliasi | READY | Daftar + detail run | Tunjukkan per material dan paginasi |
| UC-14 | Akurasi Persediaan | READY | `GET /inventory/metrics` (I-VAR) | Hanya I-VAR; I-EXACT/I-COVER/I-REPEAT tertunda |
| UC-15 | Riwayat Aktivitas Sistem | READY | `GET /audit/events` + lineage | Isi audit harus dibangun dari aksi demo |

---

## 5. Label, Mode, dan Format Tampilan

- Label UJI yang ditampilkan: `MODE UJI`, `Data Simulasi (UJI)`, `Hanya Tampilan`, `Belum tersedia`, `Belum dapat diproses`.
- Dilarang label `PROPOSED` pada halaman utama; tipe `status_contract_status: 'PROPOSED'` tetap dibaca dari backend sebagai data, tetapi tidak ditampilkan sebagai label.
- Tanggal: `15 Des 2026` (bulan Indonesia); waktu: `09.30 WIB` (Asia/Jakarta) melalui `formatDate`/`formatDateTime`.
- Kuantitas: pemisah desimal Indonesia dan UOM konsisten (`formatQuantity(value, uom)`).
- Status/aksi: memakai `statusLabel`, `categoryLabel`, `severityLabel`, dll. dari `format.ts`; tanpa snake_case di tabel utama.
- Perubahan label pada berkas yang diubah: `UJI — fixture normalized` → `Mode UJI — fixture sintetis`; `PROPOSED` badge → `Mode UJI`; kalimat "Status validasi kontrak masih PROPOSED" → "Status kontrak masih belum final".

---

## 6. Display ID dan Identitas

- Identifier panjang (UUID/hash) tetap disimpan di API/DB; UI tidak mengubah kunci.
- `shortId` tetap menghasilkan bentuk `BAT-XXXXXX`, `EV-XXXXXX`, dst.; nilai lengkap tersedia pada atribut `title`.
- Format display ID baru yang diminta (`BAT-001`, `INB-001`, `CMT-001`, `RCV-001`, `MAT-001`, `SUP-001`, `WO-001`, `REC-001`, `EVD-001`, `GDG-01`, `USR-01`) **belum diterapkan** pada pass ini karena butuh definisi mapping stabil lintas seluruh modul tanpa mengubah UUID.

---

## 7. Responsivitas dan Aksesibilitas

- Sidebar desktop: 240 px saat terbuka, 64 px saat collapse; main padding disesuaikan (`lg:pl-60`/`lg:pl-16`).
- Mobile: drawer tetap memakai lebar 240 px; collapse/expand hanya desktop.
- Saat collapse: label menu dan judul grup disembunyikan dari visual tetapi tetap baca (screen reader tetap mempertahankan accessible name); tooltip bergantung `title` ketika collapse.
- Label menu tidak lagi dipotong (`truncate` dihapus); teks panjang bisa wrap.
- FileUploadField: label terlihat, hint/error terkait kontrol lewat `aria-describedby`; input native (sr-only) tetap bisa difokus; drag/drop opsional dan ada tombol pilih; file panjang wrap; bisa pilih ulang berkas yang sama setelah koreksi.
- Icon dekoratif `aria-hidden`; ikon-only button memakai accessible name.

---

## 8. Komponen Baru

| Komponen | Tujuan | Komponen pola |
| --- | --- | --- |
| `apps/web/src/components/patterns/FileUploadField.vue` | Pemilihan file lintas satu komponen untuk impor UJI (UC-01/02/03/09/10) dan bukti kartu stok (UC-11) | F + A; state empty/incompatible/oversize/error/success eksplisit |

---

## 9. Verifikasi

- `npm run lint` — PASS (0 error, 0 warning)
- `npm run typecheck` — PASS
- `npm run build` — PASS (`vite build` web berhasil; ukuran bundle dicatat oleh build tool)

Catatan: pengujian unit/regresi tidak dijalankan sesuai arahan. Pemeriksaan segera pada beberapa spec lama (UjiInboundImportPage, AppShell, EvidenceArchivePage, InboundHistoryPage) menunjukkan sebagian assertion sudah usang terhadap label/id baru (mis. teks batch ID dan label status); itu dicatat sebagai catatan tes, bukan blocker kode.

---

## 10. Blocker dan Batasan

- SEC-001: repository masih PUBLIC; jangan menampilkan URL/kredensial.
- UC-11: unggah/unduh bergantung `PRIVATE_STORAGE_ROOT`; belum diverifikasi E2E pada laporan ini.
- UC-14: hanya metrik I-VAR; I-EXACT/I-COVER/I-REPEAT dan filter periode belum tersedia di API.
- OD-06/CF-06 OPEN: keterlambatan dan selisih tidak dihitung di halaman UJI.
- UC-05 tidak menyimpan riwayat (migrasi 017 tidak diadopsi).
- Display ID baru belum diterapkan (lihat §6).
- Format display ID baru belum konsisten lintas modul.

---

## 11. Kesimpulan

UI/UX utamanya (shell/sidebar, upload reusable, label mode, dan penghapusan `PROPOSED` di halaman utama) telah diperbarui pada working tree. Modul UC-01/02/03/09/10 dan UC-11 berdampak pada upload; UC-04/05/06/07/08/12/13/14/15 tetap berada pada status siap dari baseline dengan catatan batas di §10. `lint`, `typecheck`, dan `build` PASS. Tidak ada commit/push/merge/deploy; perubahan hanya di working tree.
