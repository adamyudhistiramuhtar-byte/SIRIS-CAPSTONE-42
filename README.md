# SIRIS — Sistem Informasi Rekonsiliasi dan Inventaris Stok

SIRIS adalah aplikasi pendamping Erasoft untuk Warehouse PT Harina Chemicals Industry. Capstone Project Kelompok 42 mengembangkan aplikasi ini dengan metodologi Evolutionary Prototyping. SIRIS membantu tim memantau penerimaan dan persediaan, merekonsiliasi stok fisik dengan data sumber, serta menelusuri keputusan dan bukti antar-role.

| Role | Alur utama |
| --- | --- |
| Purchasing | Pemantauan pemasok, penerimaan, dan tindak lanjut kasus |
| Warehouse | Impor data, stok opname, rekonsiliasi, dan pengelolaan bukti |
| Production | Pemantauan kebutuhan material dan tindak lanjut operasional sesuai scope |
| Management | Pengawasan, persetujuan, laporan, dan administrasi akun berizin |

## Teknologi dan struktur

Monorepo memakai Node.js 22, npm workspaces, TypeScript, dan PostgreSQL 16 untuk CI dan staging. Frontend menggunakan Vue 3 dan Vite. Backend menggunakan Express.

| Direktori | Isi |
| --- | --- |
| `apps/web` | Antarmuka web dan pengujian browser |
| `apps/api` | REST API, autentikasi, RBAC, audit, dan akses database |
| `packages/contracts` | Tipe dan kontrak bersama |
| `database` | Migrasi, preflight SQL, seed, dan fixture sintetis |
| `scripts`, `tests` | Migrasi, provisioning, dan pengujian integrasi |
| `deploy/staging-templates`, `.github/workflows` | Template deployment dan CI |

## Pengembangan lokal

Siapkan Node.js 22, npm, PostgreSQL 16 dan klien `psql`. Pengujian browser juga memerlukan Chrome atau Chromium.

```bash
npm ci
cp .env.example .env
npm run build:contracts
```

Siapkan database UJI dan role terpisah untuk runtime dan migrasi. Isi `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `ALLOWED_ORIGIN`, dan lokasi storage privat pada konfigurasi lokal. Ikuti [panduan database](database/README.md) untuk provisioning, migrasi, dan seed akun UJI. Simpan kredensial di luar Git.

```bash
npm run db:migrate -- --uji-v2
npm run dev:all
```

Buka [frontend lokal](http://localhost:5173/). Gunakan `VITE_API_BASE_URL=/api/v1` dan cantumkan origin frontend di `ALLOWED_ORIGIN`. Periksa `/health` dan `/ready` pada port API yang dikonfigurasi.

## Pengujian

```bash
npm run lint
npm run typecheck
npm run build
npm test
npm run check:repo
```

Jalankan `bash scripts/test-backend-release.sh gate` untuk gate backend dengan cluster PostgreSQL disposable. Jalankan `npm run test:e2e` pada instance UJI terisolasi dengan browser dan akun sintetis yang diatur melalui environment.

## Staging dan batas penggunaan

Promosi kode mengikuti [panduan kontribusi](CONTRIBUTING.md). Gunakan [runbook staging UJI](development-docs/improvement/v2/STAGING_DEPLOYMENT_RUNBOOK.md) dan [prosedur rollback](development-docs/improvement/v2/RELEASE_ROLLBACK_RUNBOOK.md) untuk build dari commit, database khusus staging, HTTPS, dan storage bukti privat.

Baseline proyek mencakup 16 UC, 29 FR, dan 14 NFR. Implementasi UJI v2 dilacak dalam [matriks 24 UC](development-docs/improvement/v2/TRACEABILITY_24_UC.md). SIRIS memakai data sintetis pada UJI. Operasional ACTUAL memerlukan otorisasi terpisah. Redaksi resmi aturan bisnis, target SLA dan volume, validasi aksesibilitas lengkap, verifikasi host staging, dan UAT pemangku kepentingan tetap terbuka sesuai [checklist penerimaan](development-docs/improvement/v2/FINAL_STAKEHOLDER_ACCEPTANCE_CHECKLIST.md).

## Dokumentasi teknis

- [Kebutuhan dan dokumentasi proyek](development-docs/00_MASTER_DOCUMENTATION_INDEX.md)
- [Arsitektur](development-docs/06_SOFTWARE_ARCHITECTURE_DESIGN.md)
- [Kontrak API UJI](development-docs/improvement/v2/BACKEND_API_FREEZE.md)
- [RBAC dan scope akses](development-docs/improvement/v2/RBAC_DECISION_MATRIX.md)
- [Konfigurasi environment](development-docs/improvement/v2/ENVIRONMENT_CONFIGURATION_MATRIX.md)
