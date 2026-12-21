# Integritas repository SIRIS

Branch aktif `feature/backend-logic-completion` dan baseline lokal `development` menunjuk ke HEAD `c604941`. Index asli kosong dari perubahan staged. Working tree awal mencatat 117 berkas berubah, satu path dihapus dan 67 path belum tracked. Saat closure berakhir, tujuh dokumen baru membawa jumlah untracked menjadi 74, dengan satu penghapusan dan 117 berkas tracked berubah. Salinan disposable memuat 508 berkas kandidat dan menggunakan index tersendiri.

## Disposisi 15 temuan Phase 11

| No. | Temuan index asli | Bukti dan penyelesaian |
|---:|---|---|
| 1 | Proposal `database/migrations/proposed/018_reconcile_idempotency_scope.sql` hilang di working tree | Dipindah ke proposal 024. `git show HEAD:<path> \| cmp -s - <path-baru>` exit 0. Nomor 024 tetap proposal dan tidak ada dalam ledger kanonik. |
| 2 | Final backend spec belum tracked | Ada dan terbaca pada kandidat. |
| 3 | Business review V2 belum tracked | Ada dan terbaca pada kandidat. |
| 4 | `auth/data-scope.ts` belum tracked | Ada pada kandidat. Dipakai API. |
| 5 | `shared/business-time.ts` belum tracked | Ada pada kandidat. Dipakai batas periode bisnis. |
| 6 | `shared/cursor.ts` belum tracked | Ada pada kandidat. Dipakai pagination scoped. |
| 7 | `inbound-history.repository.ts` belum tracked | Ada pada kandidat. Dipakai UC-07. |
| 8 | `inbound-observations.repository.ts` belum tracked | Ada pada kandidat. Memasok evaluasi inbound. |
| 9 | `shared/quantity.ts` belum tracked | Ada pada kandidat. Dipakai aritmetika kuantitas. |
| 10 | `shared/db/transaction.ts` belum tracked | Ada pada kandidat. Dipakai mutasi atomik. |
| 11 | `reconciliation.service.ts` belum tracked | Ada pada kandidat. Dipakai pencatatan run. |
| 12 | `shared/db/idempotency.ts` belum tracked | Ada pada kandidat. Dipakai replay durable. |
| 13 | Migrasi kanonik 019 belum tracked | Ada pada kandidat dan termasuk ledger fresh/upgrade. |
| 14 | Proposal 024 belum tracked | Ada pada kandidat. Perbandingan byte tercatat pada baris 1. |
| 15 | Implementation state belum tracked | Ada pada kandidat dan memuat rekam Phase 2–11 serta release closure. |

Keempat belas tautan berasal dari [status implementasi Phase 0/1](../../development-docs/IMPLEMENTATION_STATUS.md). Kandidat terdiri dari berkas tracked yang masih ada dan berkas untracked yang non-ignored. Pemeriksaan menolak file sensitif dan symlink sebelum membuka konten. Salinan disposable menggunakan index tersendiri. Pemeriksaan index asli tetap exit 1 dengan 15 temuan. Persetujuan pencatatan seluruh kandidat di Git asli adalah keputusan pemilik.

## Kode, konfigurasi, dan migrasi

- `scripts/check_repository.py` memakai daftar Git untuk mode workspace. Path credential yang kasus hurufnya bervariasi ditolak sebelum dibuka, termasuk jika masuk index. Path tracked yang hilang dilaporkan secara spesifik. Mode CI tetap memeriksa kelengkapan tracked.
- Trigger workflow diselaraskan dengan `development`, `staging`, `production`, dan push `feature/**`. `scripts/branches.json` masih memuat snapshot pembagian branch historis yang divalidasi untuk arsip. Registry tersebut tidak dipakai menentukan target CI atau membuat branch dalam closure ini. CI remote belum dijalankan.
- Salinan kandidat memperoleh dependencies lewat `npm ci --offline --no-audit --no-fund`. Source runtime, contracts, fixtures, runner, dan dokumen tersedia di salinan. Node 24.21.0, npm 11.19.0, Chrome 159, dan PostgreSQL 18.6 berasal dari host. Cache npm adalah prasyarat untuk perintah offline. Gunakan `npm ci` pada mesin bersih dengan registry yang diizinkan.
- Isi migrasi kanonik yang sudah tracked hingga 018 cocok dengan HEAD. Nomor 019–023 berada langsung pada root migrations. Proposal 024 berada di subdirektori. Runner resmi menggunakan ledger dan proposal tidak diterapkan. Pemeriksaan hanya memakai database disposable.
- Diff seluruh kandidat dibandingkan dengan HEAD asli, sehingga berkas baru turut diperiksa. Satu baris kosong pada helper idempotency dan dua pemisah baris Markdown V2 dirapikan agar diff release bersih.
- `test:e2e` lama membaca konfigurasi lokal bila digunakan. Penutupan ini menggunakan mode `frontend` dan `runtime` dari runner disposable sebagai browser acceptance dan server smoke. Keduanya memakai nilai UJI yang dihasilkan runner.

## Vue dan keamanan artefak

Lint mereproduksi 95 warning pada tujuh halaman. Rinciannya 80 `vue/singleline-html-element-content-newline`, 13 `vue/max-attributes-per-line`, dan 2 `vue/attributes-order`. Sebaran per halaman adalah exception 9, inbound history 53, notifikasi 2, supplier metrics 1, reconciliation history 9, reconciliation preview 19, dan WO 2. Semua diagnostik dari run ini adalah format template. Baseline 0 berasal dari working tree sebelumnya. Tanpa snapshot antara kedua keadaan, perubahan persis yang memunculkan warning tidak dapat diatribusikan dengan pasti. Perubahan pengguna di halaman tersebut dipertahankan.

Pemeriksaan teredaksi mencakup kandidat, dokumentasi, dan template environment. Ia hanya mencatat kategori pola serta path dan nomor baris bila ada temuan. Credential file dan konfigurasi lokal di luar kandidat. Akun CI adalah fixture sementara untuk database service CI. Runtime memblokir autentikasi UJI saat `NODE_ENV=production` dan connection URL pada schema tidak memiliki default yang berisi kredensial. Konfigurasi deployment yang sebenarnya dan riwayat isi Git berada di luar bukti pemeriksaan ini. Credential gate tetap BLOCKED.

[Bukti pengujian dan keputusan](SIRIS_FINAL_RELEASE_REPORT.md) · [Kontrak API](SIRIS_BACKEND_API_CONTRACT.md)
