# QA Readiness Checklist — Target 16 Desember 2026

- **Tanggal penyusunan:** 13 Desember 2026
- **Update terakhir:** 14 Desember 2026 (`API-003` & `UI-001` resolved, E2E `19/19 PASS`)
- **Target QA Start:** Rabu, 16 Desember 2026
- **Repository:** `adamyudhistiramuhtar-byte/SIRIS-CAPSTONE-42`

---

## 1. Repository, Keamanan & Governance
- [ ] **SEC-001:** Visibility repository `SIRIS-CAPSTONE-42` diubah dari `PUBLIC` ke `PRIVATE` oleh pemilik.
- [x] Branch permanen `development`, `staging`, dan `production` tersedia; `development` adalah default branch.
- [x] `legacy` remote dikonfigurasi read-only (`DISABLED` push).
- [x] Pemeriksaan file ter-track (`npm run check:repo`) lulus (`findings=0`, tidak ada `.env` atau secret).
- [ ] Perubahan `feature/sprint4-integration-readiness` & adopsi selektif PR #86 di-review dan di-merge ke `development`, lalu dipromosikan ke `staging` untuk QA.

## 2. Build, Lint & Unit Test Baseline
- [x] `npm ci` berhasil (476 packages).
- [x] `npm run lint` lulus.
- [x] `npm run typecheck` lulus (`@siris/contracts`, `@siris/api`, `@siris/web`).
- [x] `npm run build` lulus (`contracts`, `api`, `web`).
- [x] `npm run tokens:check` lulus (424 token sinkron).
- [x] `npm run test:unit` lulus (`59/59` berkas, `620/620` tes).

## 3. Environment QA & Database PostgreSQL UJI (Target: 15 Desember 2026)
- [x] Instance PostgreSQL UJI tersedia (`PostgreSQL 18.6 (Postgres.app)` pada `localhost:5432`, database `siris_uji`).
- [x] Role `siris_app` (non-superuser, tanpa `CREATE` di `public`, DML aktif) & `siris_migrator` terverifikasi; catatan: kepemilikan 25 tabel `siris_uji` masih pada `adamyudhistira` (`DB-002`, review Amel).
- [x] Migrasi `001`–`016` diterapkan (`npm run db:migrate` exit 0) dan 16 checksum SHA-256 pada `siris_schema_migrations` tervalidasi cocok 100%.
- [x] Seed data master (`2` gudang, `3` material UJI, `2` supplier UJI, `2` WO material) & `4` akun UJI (`uji_purchasing`, `uji_warehouse`, `uji_production`, `uji_management`) dijalankan (`npm run db:seed:uji-users`).
- [x] Variabel lingkungan `.env` lokal lengkap (tanpa commit ke Git) dan `PRIVATE_STORAGE_ROOT=./private/evidence-uji` (`chmod 700`).
- [x] `npm run test:integration` lulus (`14/14` berkas, `43 passed`, `12 skipped` guard destruktif pada `siris_uji`; jalankan dengan `.env` dimuat agar 2 tes role runtime tidak ter-skip).
- [x] `npm run test:e2e` (diperluas menjadi 19 skenario): **`19 PASS, 0 FAIL`**, `pageerror=0`, `failedRequests=0`, `http5xx=0` (sisa `consoleErrors=7` = `401 /auth/session` pra-login yang memang diharapkan + satu `404` `/socket.io/`). `API-003` dan `UI-001` terbukti tertutup.

## 5. Keputusan Staging Promotion (GO / NO-GO)
- **Status saat ini: NO-GO** untuk promosi `development -> staging` sampai:
  1. `SEC-001`: Visibility repository diubah ke `PRIVATE`.
  2. `DB-002`: Kepemilikan 25 tabel `siris_uji` ditransfer ke `siris_migrator` setelah approval Amel (verifikasi disposable DB sudah lulus).
  3. `VSL-01..02`: `HomePage.vue` dan standar label P0 selesai.
  4. PR `feature/sprint4-integration-readiness` direview dan di-merge ke `development`.
- **Sudah tertutup (14 Des 2026):** `API-003` (cutoff FK 500 → `422 CUTOFF_UNVERIFIED` + fixture selaras) dan `UI-001` (logout 204), dibuktikan E2E `19/19 PASS` dengan `http5xx=0`.

## 4. Kesiapan Fungsional & UI Sebelum QA (14–15 Desember 2026)
- [x] Menu navigasi UC-04, UC-05, UC-06, UC-11, UC-13 diaktifkan pada `navigation.ts`.
- [ ] `HomePage.vue` diselaraskan (VSL-02).
- [ ] Standar penamaan & label UI (`SIRIS_UI_NAMING_LABEL_STANDARD.md`) diterapkan untuk item P0 (VSL-01, VSL-03).
- [ ] Halaman UC-05, UC-06, UC-13 memakai tabel terstruktur yang ramah pengguna (VSL-04).
- [x] Fixture data UJI untuk 5 jenis impor (`EXPECTED`, `COMMITMENT`, `RECEIVING`, `STOCK`, `COUNT`) siap dan berlabel **UJI** (diverifikasi E2E: kelima jenis berhasil staging + validasi + preview + cancel; `STOCK`/`COUNT` memakai cutoff `40000000-0000-4000-8000-000000000001`).
