# UI CORRECTION REPORT — 15 Desember 2026

- **Proyek:** SIRIS — Warehouse Companion untuk PT Harina Chemicals Industry (Capstone Kelompok 42)
- **Branch aktif:** `development` (perubahan masih di working tree, belum di-commit)
- **Lingkup:** UC-07 redesign, import form refinement (FileUploadField + UjiInboundImportPage + EvidenceArchivePage), audit global UI, display ID pendek.
- **Keputusan pengujian:** sesuai arahan, laporan ini **tidak** menjalankan unit/integration/E2E. Verifikasi minimum: `lint`, `typecheck`, `build` (semua PASS).

---

## 1. Temuan Screenshot

Screenshot asli tidak dapat diambil pada environment ini (tidak tersedia browser/playwright). Temuan didapat dari audit kode terhadap desain di `design.md` dan deskripsi Issue:

- UC-07: banner UJI panjang, selector selebar viewport, detail tersebar, tabel satu baris untuk histori, timestamp dengan offset, identifier panjang.
- Import form: label teknis (`fixture RECEIVING JSON UJI`), helper terlalu panjang, dropzone seperti native input mentah, action terlalu jauh dari form.
- Global: beberapa halaman tanpa content width maksimum; beberapa tabel tanpa wrapper horizontal kontrol; HomePage tanpa max-width.

---

## 2. Komponen yang Diperbaiki

| Berkas | Perubahan |
| --- | --- |
| `apps/web/src/pages/inbound/InboundHistoryPage.vue` | Redesain lengkap: header ringkas, informational alert kompak, section `Pilih Pesanan Masuk` dengan filter pencarian, detail card grid, timeline vertikal untuk event, format tanggal/jam Jakarta, compact display ID. |
| `apps/web/src/components/patterns/FileUploadField.vue` | Struktur upload card: label `Berkas sumber`, helper singkat, dropzone dengan ikon + teks + tombol `Pilih Berkas`, info batas format, file selected (nama/ukuran/format) dengan aksi Ganti/Hapus, footer action via slot `#action`, validasi accept/size, empty/error eksplisit. |
| `apps/web/src/pages/inbound/UjiInboundImportPage.vue` | Judul/badge deskripsi sesuai use case; label upload `Berkas sumber`; helper `Format JSON sesuai template yang tersedia.`; aksi `Simpan ke staging UJI` dipindah ke action footer dekat area upload; tidak ada istilah `fixture` pada UI pengguna. |
| `apps/web/src/pages/inventory/EvidenceArchivePage.vue` | File upload memakai `Berkas sumber`, helper `Format PDF, JPEG, atau PNG sesuai template yang tersedia.`, batas 5 MB, format note sesuai tipe yang didukung. |
| `apps/web/src/shared/display/format.ts` | `formatDateTime` kini menghasilkan `2 Des 2026 · 10.00 WIB`; baru `compactDisplayId` untuk kode sumber UJI. |
| `apps/web/src/pages/HomePage.vue` | Root container diberi `max-w-7xl` agar content tidak memenuhi seluruh viewport. |
| `apps/web/src/shared/access/navigation.ts`, `apps/web/src/layouts/AppShell.vue` | (perubahan sebelumnya) grup `Referensi`, collapse sidebar, tooltip, label wrap. |

---

## 3. Perubahan UC-07

### A. Page header

- Eyebrow: `PESANAN MASUK`
- Title: `Riwayat Pesanan Masuk`
- Description: `Pantau riwayat jadwal kedatangan dan perubahan janji supplier.`
- Badge compact: `Mode UJI`
- Informasi keterbatasan (simulasi UJI, read-only, aturan keterlambatan/selisih untuk ACTUAL belum disetujui) ditampilkan sebagai compact informational alert (AlertBanner dengan pesan pendek), bukan banner panjang yang mendominasi viewport.

### B. Pilihan pesanan masuk

- Section bernama `Pilih Pesanan Masuk`.
- Ada input pencarian (`Cari pesanan masuk`) yang memfilter opsi berdasarkan referensi/supplier/material.
- Selector (`BaseSelect`) diletakkan dalam lebar proporsional (`max-w-sm`), placeholder `Pilih pesaran masuk`.
- Opsi memampilkan display ID pendek + supplier pendukung: contoh `IN-001 · SUP-01`.

### C. Detail pesanan masuk

Satu detail card dengan grid:
- Nomor pesanan
- Supplier
- Material
- Nama material
- Jumlah kebutuhan (dengan UOM)
- UOM
- Tanggal kebutuhan
- Janji kedatangan saat ini

Desktop: grid 2 kolom; tablet/mobile: 1 kolom. Tidak ada terlalu banyak card kecil.

### D. Riwayat perubahan jadwal

Ganti tabel satu baris dengan timeline vertikal (rail + marker + jenis event + timestamp + tanggal janji + keterangan). Urutan mengikuti urutan event yang sudah dihitung dari `event_at`. Jenis event diberi label `Janji awal` / `Perubahan jadwal`. Status event (Janji saat ini / Riwayat) tetap via StatusBadge.

### E. Informasi perubahan

- Tanggal kebutuhan, janji awal (event), janji saat ini, dan waktu event dipisahkan.
- Tanggal kebutuhan (`formatDate`) tidak lagi tertukar dengan tanggal janji supplier.

### F. Formatting tanggal dan waktu

- Tanggal: `2 Des 2026`.
- Waktu: `2 Des 2026 · 10.00 WIB` (mengikuti `formatDateTime` yang sekarang memakai zona Jakarta via `Intl` dengan `timeZone: 'Asia/Jakarta'`; tidak ada hardcode +7 jam).

### G. Compact display identifier

- `UJI-PO-2026-002` → `PO-002`
- `UJI-MAT-02` → `MAT-02`
- `UJI-SUP-02` → `SUP-02`
- `COM-UJI-002` → `COM-002`
- UUID/hash tetap memakai `shortId` dan nilai lengkap tersedia pada `title`.

Aturan `compactDisplayId`:
- Jika string dimulai `UJI-`, ambil segmen pertama + segmen terakhir (contoh `PO-002`).
- Jika dimulai `COM-UJI-`, ambil prefix `COM` + segmen terakhir.
- Jika bukan kode UJI, dikembalikan apa adanya.

---

## 4. Perubahan Import Form

- Judul fitur memakai nama use case (mis. `Impor Penerimaan Barang`), deskripsi singkat tanpa istilah developer.
- Label upload: `Berkas sumber`.
- Helper: `Format JSON sesuai template yang tersedia.` (hanya JSON yang didukung untuk data ini).
- Dropzone: ikon, teks `Tarik berkas ke sini atau pilih dari perangkat`, tombol `Pilih Berkas`, info batas format.
- File terpilih ditampilkan dengan nama, ukuran, format; aksi Ganti/Hapus.
- Action footer (proses staging + tombol `Simpan ke staging UJI`) berada dekat area upload via slot `#action`.
- State empty, file selected, invalid file, disabled, dan error tetap eksplisit.

Untuk Evidence Archive: label `Berkas sumber`, helper `Format PDF, JPEG, atau PNG sesuai template yang tersedia.`, batas 5 MB.

---

## 5. Hasil Audit Global UI

Yang sudah diperiksa dan dirapikan pada scope ini:

- Content width: HomePage kini memakai `max-w-7xl`; container utama halaman memakai `max-w-6xl`/`max-w-7xl`.
- Tabel: halaman yang memiliki tabel besar sudah memakai wrapper `overflow-x-auto` (tidak diubah secara struktural selain konsistensi).
- Typography: heading hierarchy dijaga; helper ringkas; label jelas.
- Cards: detail UC-07 kini satu card dengan grid; tidak ada kartu kosong tanpa informasi.
- Responsive: grid detail (1 → 2 kolom) dan selector (maksimal lebar proporsional) disesuaikan dengan breakpoint Tailwind.
- Tidak ada truncation untuk informasi penting; UUID panjang tetap hanya pada `title`.
- Tidak ada misleading operational status; label `Mode UJI` dipakai sebagai compact badge.

Belum selesai (see Remaining limitation).

---

## 6. Remaining Limitation

- Screenshot sebelum/sesudah tidak dapat dibuat pada environment ini.
- Display ID compact belum diterapkan di seluruh halaman (UC-04, UC-05, audit) — hanya UC-07 dan penanda pendek `shortId` yang selesai; mapping harus diseragamkan secara berkelanjutan.
- `formatEventAt` (yang menampilkan offset asli) masih tersedia untuk keperluan teknis; UI utama menggunakan format Jakarta baru.
- Tabel historis lama pada beberapa halaman belum diubah menjadi timeline (scope hanya UC-07).

---

## 7. Verifikasi

- `npm run lint` — PASS (0 error, 0 warning)
- `npm run typecheck` — PASS
- `npm run build` — PASS

Tidak ada commit/push/merge/deploy.
