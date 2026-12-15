# Browser E2E Report — Phase 3

Tanggal: 12 Desember 2026 (diperbarui 14 Desember 2026: 19 skenario)
Tooling commit: `6bffeb4`; baseline kode: `2426da8`

## 1. Ringkasan

Browser E2E nyata dibuat dan dijalankan memakai **Chrome sistem** melalui `playwright-core`,
tanpa mengunduh browser. Hasil: **11 PASS, 0 FAIL** pada server dev lokal. Tidak ada page error,
request gagal, atau respons 5xx selama alur.

## 2. Tooling

| Item | Nilai |
| --- | --- |
| Library | `playwright-core@1.49.1` (devDependency, pinned) |
| Browser | Chrome sistem (`/Applications/Google Chrome.app`) |
| Skrip | `scripts/e2e-smoke.mjs` |
| Perintah | `npm run test:e2e` (`node --env-file-if-exists=.env scripts/e2e-smoke.mjs`) |
| Bukti JSON | `/tmp/siris-e2e-results.json` |

Skrip menyalakan/menggunakan server yang sudah berjalan (`API :3001`, web `:5173`), login per
peran, menavigasi, memeriksa penolakan URL, menjalankan UC-01, lalu menutup browser.

## 3. Skenario dan hasil

| # | Skenario | Hasil |
| --- | --- | --- |
| 1 | Login Purchasing | PASS |
| 2 | Login Warehouse | PASS |
| 3 | Login Production | PASS |
| 4 | Login Management | PASS |
| 5 | Navigasi menu sesuai peran | PASS |
| 6 | Pengguna Purchasing → `/inventory/import-stock` | PASS (diizinkan) |
| 7 | Warehouse → `/inbound/import-reference` | PASS (ditolak) |
| 8 | Production → `/inventory/reconcile` | PASS (ditolak) |
| 9 | Management → `/inbound/import-reference` & `/audit` | PASS (ditolak) |
| 10 | UC-01: staging → validasi → preview → cancel | PASS |
| 11 | Metrik supplier + persediaan + audit | PASS |

## 4. Diagnostik

| Metrik | Nilai | Catatan |
| --- | --- | --- |
| pass | 11 | — |
| fail | 0 | — |
| pageerror | 0 | — |
| failedRequests | 0 | — |
| http5xx | 0 | — |
| console errors | 5 | 401 `/auth/session` pra-login + 404 favicon (expected) |

## 5. Keterbatasan

- Dijalankan pada lingkungan dev lokal, **bukan staging**.
- Browser headless; tidak ada screenshot; bukti berupa assertion dan JSON.
- Data UJI bergantung seed lokal; hasil deterministik untuk alur yang diuji.
- Tidak menguji beban, aksesibilitas penuh, atau browser selain Chrome.

## 6. Cara menjalankan ulang

```bash
# terminal 1: API
npm run dev:api
# terminal 2: web
npm run dev:web
# terminal 3: E2E
npm run test:e2e
```

---

## 7. Expanded 19-Scenario Run — 14 Desember 2026

Versi: branch `feature/sprint4-integration-readiness`, dijalankan terhadap API `:3001` (`apps/api`) dan web Vite `:5173` (`apps/web`) pada repo `SIRIS-CAPSTONE-42` (bukan server legacy). Chrome sistem, headless.

### 7.1 Hasil

**19 PASS, 0 FAIL** — `pageerror=0`, `failedRequests=0`, `http5xx=0`, `consoleErrors=7` (6× `401 /auth/session` pra-login yang memang diharapkan + 1× `404 /socket.io/` yang sudah ada sebelumnya). Bukti JSON: `/private/tmp/siris-e2e-results.json`.

### 7.2 Matriks skenario

| # | Peran | Skenario | Endpoint / Aksi utama | Ekspektasi | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | PURCHASING | login + Beranda | `POST /auth/login` → `/` | Redirect keluar `/login`, menu tampil | PASS |
| 2 | PURCHASING | menu Metrik Supplier | render tautan `/inbound/metrics` | Tautan tersedia | PASS |
| 3 | PURCHASING | ditolak `/inventory/import-stock` | guard rute | Redirect `akses-ditolak` | PASS |
| 4 | PURCHASING | UC-01 lifecycle | `POST /imports` (EXPECTED) → validate → preview → cancel | Staging tersimpan, preview terbaca, batch `CANCELLED` | PASS |
| 5 | PURCHASING | UC-02 lifecycle | `POST /imports` (COMMITMENT) → … → cancel | idem | PASS |
| 6 | PURCHASING | Riwayat Inbound UC-07 | `GET /inbound/history` | Halaman termuat | PASS |
| 7 | PURCHASING | Metrik Supplier (UC-08) | `GET /inbound/metrics` | Halaman termuat | PASS |
| 8 | WAREHOUSE | diizinkan `/audit` | `GET /audit/events` (UI) | Tidak dialihkan | PASS |
| 9 | WAREHOUSE | Metrik Persediaan (UC-14) | `GET /inventory/metrics` | Halaman termuat | PASS |
| 10 | WAREHOUSE | UC-03 lifecycle | `POST /imports` (RECEIVING) → … → cancel | idem | PASS |
| 11 | WAREHOUSE | UC-09 lifecycle | `POST /imports` (STOCK, cutoff `40000000-…-001`) → … → cancel | Staging `2` baris, tidak `500` | PASS |
| 12 | WAREHOUSE | UC-10 lifecycle | `POST /imports` (COUNT, cutoff `40000000-…-001`) → … → cancel | Staging `2` baris, tidak `500` | PASS |
| 13 | WAREHOUSE | Rekonsiliasi Stok UC-12 | render `/inventory/reconcile` (preview) | Halaman termuat | PASS |
| 14 | WAREHOUSE | ditolak `/inbound/import-reference` | guard rute | Redirect `akses-ditolak` | PASS |
| 15 | PRODUCTION | Referensi Material WO UC-06 | `GET /materials/work-orders` | Halaman termuat | PASS |
| 16 | PRODUCTION | ditolak `/inventory/reconcile` | guard rute | Redirect `akses-ditolak` | PASS |
| 17 | MANAGEMENT | ditolak `/inbound/import-reference` | guard rute | Redirect `akses-ditolak` | PASS |
| 18 | MANAGEMENT | ditolak `/audit` | guard rute | Redirect `akses-ditolak` | PASS |
| 19 | MANAGEMENT | logout mengakhiri sesi | `POST /auth/logout` (`204`) → `/login` | Cookie `siris_session` hilang; `GET /auth/session` cookie lama `401`; rute terlindungi → `/login` | PASS |

### 7.3 Akar masalah yang diperbaiki (ringkas)

1. **API-003 (UC-09/UC-10):** `cutoff_id` fixture tidak ada di `cutoff_contexts` → FK `23503`, lalu error DB tertelan menjadi `500`. Perbaikan: fixture diselaraskan ke `40000000-0000-4000-8000-000000000001`; `createBatch()` memverifikasi cutoff UJI via `assertLockedCutoff()` → `422 CUTOFF_UNVERIFIED`; `AppError` diteruskan apa adanya.
2. **UI-001 (logout):** `POST /auth/logout` `204` tanpa body; `apiClient.request()` gagal parse JSON dan melempar, sehingga clear sesi & redirect tidak terjadi. Perbaikan: `apps/web/src/shared/api/client.ts` mengembalikan `{ data: undefined }` untuk `204`/`content-length: 0`.

### 7.4 Bukti efek DB (dari run 14 Des)

| Batch | Kind | Status | `cutoff_id` | `staging_rows` |
| --- | --- | --- | --- | --- |
| `05714e7c-e34c-4a4d-bc65-23b45537806e` | STOCK | CANCELLED | `40000000-0000-4000-8000-000000000001` | 2 |
| `4d9bbe5c-3ede-4a8f-aca4-c21f9cf038dd` | COUNT | CANCELLED | `40000000-0000-4000-8000-000000000001` | 2 |

`cutoff_contexts` UJI: `40000000-0000-4000-8000-000000000001` (`warehouse_id 00000000-0000-0000-0000-000000000001`, `mode=UJI`, `status=SIMULATED`).

### 7.5 Cara menjalankan ulang

```bash
# API (cwd apps/api) dan web (cwd apps/web) harus aktif lebih dulu; health 200.
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3001/health   # 200
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5173/         # 200
npm run test:e2e                                                        # 19 PASS, 0 FAIL
```

> Catatan operasional: pada sandbox/CI yang mematikan process group saat shell berakhir, jalankan API/web dengan detach sesi (mis. `subprocess.Popen(..., start_new_session=True)`) atau terminal terpisah.
