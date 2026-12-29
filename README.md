# SIRIS — Sistem Informasi Rekonsiliasi dan Inventaris Stok

**`SIRIS-CAPSTONE-42` adalah repositori resmi Capstone Project Kelompok 42** untuk seluruh pengembangan lanjutan, integrasi, pengujian, dan rilis produksi aplikasi SIRIS.

## Ringkasan & Tujuan Proyek

SIRIS adalah aplikasi web pendamping sistem Erasoft untuk Warehouse PT Harina Chemicals Industry, dikembangkan menggunakan metodologi **Evolutionary Prototyping**. Proyek ini mendukung proses penerimaan barang (*inbound*), manajemen *work order*, pencatatan stok fisik, rekonsiliasi inventaris, serta audit dan keterlacakan bukti (*evidence*).

## Teknologi (Berdasarkan Kode Sumber Aktual)

Proyek ini menggunakan struktur monorepo npm workspaces (`packages/*`, `apps/*`):

- **Frontend (`@siris/web` — `apps/web`)**: Vue 3 (`^3.5.13`), Vue Router (`^4.5.0`), Vite (`^6.1.0`), Tailwind CSS (`^3.4.17`), `lucide-vue-next`, TypeScript (`^5.7.3`)
- **Backend (`@siris/api` — `apps/api`)**: Node.js, Express (`^4.21.2`), TypeScript (`^5.7.3`), Zod (`^3.24.1`), `pg` (`^8.13.1`), `formidable`, `pdf-lib`, `sharp`, `dotenv`
- **Shared Contracts (`@siris/contracts` — `packages/contracts`)**: Tipe dan kontrak data bersama
- **Database (`database/`)**: PostgreSQL (migrasi, *seed*, dan *fixture* SQL)
- **Pengujian & Tooling**: Vitest (`^3.0.5`), ESLint (`^9.20.0`), Prettier (`^3.5.0`), Playwright Core (`1.49.1`)

## Arsitektur Proyek

```text
├── apps/
│   ├── api/                 # REST API backend (Express + TypeScript)
│   └── web/                 # Aplikasi frontend SPA (Vue 3 + Vite)
├── packages/
│   └── contracts/           # Kontrak tipe & skema bersama (@siris/contracts)
├── database/
│   ├── migrations/          # Migrasi skema PostgreSQL
│   ├── seeds/               # Data master & akun simulasi (UJI)
│   └── fixtures/            # Fixture pengujian
├── scripts/                 # Utilitas migrasi, seeding, E2E, & pemeriksaan repo
├── tests/                   # Pengujian integrasi lintas modul
└── development-docs/        # Dokumentasi kebutuhan, arsitektur, & handoff
```

## Metodologi & Strategi Branch

Pengembangan mengikuti **Evolutionary Prototyping** dengan tata kelola tiga branch permanen:

| Branch | Tujuan |
| --- | --- |
| `development` | Branch default; integrasi dan pengembangan utama |
| `staging` | Pengujian terintegrasi dan *User Acceptance Testing* (UAT) |
| `production` | Rilis stabil yang telah disetujui |

Alur promosi kode:

```text
feature/*  ──▶  development  ──▶  staging  ──▶  production
```

- Branch fitur sementara hanya menggunakan namespace `feature/*`, dimulai dari `development`, dan maksimal **satu** branch fitur aktif pada satu waktu.
- Penggabungan ke branch permanen hanya melalui Pull Request dengan metode **Squash Merge**.
- Lihat [CONTRIBUTING.md](CONTRIBUTING.md) untuk aturan tata kelola lengkap.

## Pengaturan Lokal & Konfigurasi Lingkungan

1. **Instalasi dependensi**:
   ```bash
   npm ci
   npm run build:contracts
   ```
2. **Konfigurasi variabel lingkungan**:
   Salin `.env.example` menjadi `.env` dan sesuaikan nilainya secara lokal. Jangan pernah melakukan commit file `.env`, kredensial, atau kunci privat ke repositori.
   ```bash
   cp .env.example .env
   ```
3. **Migrasi & *seed* database PostgreSQL** (lihat [database/README.md](database/README.md)):
   ```bash
   npm run db:migrate
   npm run db:seed:uji-users
   ```
4. **Menjalankan server pengembangan**:
   ```bash
   npm run dev:all
   ```

   Buka [SIRIS lokal](http://localhost:5173/). Pastikan `ALLOWED_ORIGIN` memuat `http://localhost:5173` dan `VITE_API_BASE_URL=/api/v1`. Hentikan proses dev lama sebelum menjalankan keduanya bersama-sama.

   Untuk memeriksa PostgreSQL yang digunakan API, buka [readiness API](http://127.0.0.1:3001/ready) pada port API yang dikonfigurasi. Jika statusnya 503, periksa koneksi, migrasi yang sesuai dengan skema UJI, dan direktori penyimpanan privat di konfigurasi lokal. Server PostgreSQL yang sudah berjalan dapat dipakai langsung melalui `DATABASE_URL`.

## Perintah Build & Pengujian

Berdasarkan skrip pada `package.json`:

```bash
npm run lint              # Pemeriksaan ESLint
npm run typecheck         # Build @siris/contracts & typecheck seluruh workspace
npm run build             # Build contracts, api, dan web
npm run test              # Menjalankan seluruh suite Vitest
npm run test:unit         # Menjalankan unit test di apps/
npm run test:integration  # Menjalankan integration test di tests/integration/
npm run check:repo        # Pemeriksaan file ter-track (scripts/check_repository.py)
```

## Dokumentasi Lanjutan

- [Indeks Dokumentasi Pengembangan](development-docs/00_MASTER_DOCUMENTATION_INDEX.md)
- [Panduan Kontribusi](CONTRIBUTING.md)
- [Panduan Agen AI](AGENTS.md)
- [Panduan Database](database/README.md)
- [Handoff improvement v2.0](development-docs/improvement/v2/PHASE_LEDGER.md) dan [catatan fondasi Phase 01](development-docs/improvement/v2/PHASE01_FOUNDATION_NOTES.md)
- [Hasil gate sistem Phase 15](development-docs/improvement/v2/FINAL_SYSTEM_GATE_REPORT.md) dan [bukti screenshot UJI](development-docs/improvement/v2/FINAL_SCREENSHOT_INDEX.md)
