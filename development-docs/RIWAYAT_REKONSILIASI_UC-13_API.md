# Kebutuhan API Riwayat Rekonsiliasi (UC-13) — Fakta dari Kode

Tanggal penyusunan: 15 Desember 2026
Basis: branch `development` pada commit `c604941`, ditambah tes pada branch `feature/inventory-db-hardening`.
Status kontrak: **PROPOSED** (respons API sendiri mencantumkan `contract_status: 'PROPOSED'`).

Dokumen ini hanya mencatat perilaku yang dapat dibuktikan dari kode dan tes di repositori. Dokumen ini **tidak** menetapkan aturan bisnis baru. Keputusan yang masih terbuka ditandai pada bagian terakhir dan tetap mengikuti [DOC-09](09_API_SPECIFICATION.md) serta [DOC-05](05_BUSINESS_RULES_RBAC.md).

## 1. Ringkasan status

| Komponen | Status menurut kode | Bukti |
| --- | --- | --- |
| Penyimpanan run dan line | Tersedia: tabel `reconciliation_runs` dan `reconciliation_lines` | `database/migrations/013_uji_reconciliation_evidence_tables.sql` |
| Pembuatan run (API-13) | Tersedia: `POST /api/v1/inventory/reconciliations` | `apps/api/src/modules/reconciliation/reconciliation.routes.ts` |
| Detail run (API-14) | Tersedia: `GET /api/v1/inventory/reconciliations/:runId` | idem |
| Daftar riwayat (API-15) | Tersedia: `GET /api/v1/inventory/reconciliations` | idem |
| Halaman UC-13 (`/inventory/history`) | Tersedia sebagai daftar generik yang memanggil API-15 | `apps/web/src/router/index.ts`, `apps/web/src/pages/ApiBackedListPage.vue` |
| Keputusan D-05 (identitas/pakai ulang run) | **Belum diputuskan** | Teks `open_decisions` pada `GET /inventory/reconciliation` |
| Keputusan D-06 (pemilihan latest run) | **Belum diputuskan** | idem |

Kesimpulan: UC-13 berstatus **PARTIAL**. Endpoint daftar dan detail sudah membaca run tersimpan, tetapi semantik identitas run (D-05) dan pemilihan run terbaru (D-06) belum menjadi keputusan proyek.

## 2. Akses

- Kedua endpoint memerlukan sesi yang sah (cookie sesi). Tanpa sesi, middleware autentikasi menolak dengan 401 `UNAUTHORIZED`.
- Role yang diizinkan untuk UC-13: `WAREHOUSE` dan `MANAGEMENT` (`useCaseRoleMap` pada `apps/api/src/auth/auth.middleware.ts`). Role lain ditolak 403 `FORBIDDEN`.
- Gudang yang diminta (daftar) atau gudang batch STOCK milik run (detail) harus termasuk penugasan gudang sesi. Jika tidak, ditolak 403 `FORBIDDEN`.
- Pembuatan run (API-13) hanya untuk UC-12 (`WAREHOUSE`). `MANAGEMENT` dapat membaca riwayat, tetapi tidak dapat membuat run.

## 3. `GET /api/v1/inventory/reconciliations` (daftar, API-15)

Parameter query (skema `strict`; parameter lain ditolak):

| Parameter | Aturan dalam kode | Bawaan |
| --- | --- | --- |
| `warehouse_id` | UUID, wajib | — |
| `mode` | `ACTUAL` atau `UJI`; `ACTUAL` ditolak 422 `MODE_NOT_ENABLED` | `UJI` |
| `from` | Format `YYYY-MM-DD`; filter `created_at >= from` | — |
| `to` | Format `YYYY-MM-DD`; filter `created_at < to + 1 hari` | — |
| `cursor` | String 1–256; base64url dari `{ t, id }` | — |
| `limit` | Bilangan bulat 1–100 | 20 |

Parameter tidak valid menghasilkan 400 `INVALID_RECONCILIATION_QUERY`; cursor rusak menghasilkan 400 `INVALID_CURSOR`.

Perilaku:

- Run difilter melalui batch STOCK milik snapshot run (`import_batches.warehouse_id` dan `import_batches.mode`).
- Urutan `created_at DESC, id DESC`, dengan paginasi keyset `(created_at, id) <` nilai cursor.
- Route mengambil `limit + 1` baris; `next_cursor` terisi hanya bila masih ada baris berikutnya.

Bentuk `data` respons 200:

```json
{
  "items": [
    { "id": "<uuid run>", "stock_snapshot_id": "<uuid>", "count_session_id": "<uuid>",
      "rule_version": "uji-engine/proposed-0.1", "created_at": "<ISO-8601 UTC>",
      "warehouse_id": "<uuid>", "warehouse_code": "<kode gudang>",
      "status": "MATCHED | DISCREPANCY | NEEDS_REVIEW",
      "material_count": 2, "variance_count": 1, "review_count": 2, "total_variance": "-10.000000" }
  ],
  "next_cursor": "<string> | null",
  "data_status": "UJI",
  "contract_status": "PROPOSED"
}
```

## 4. `GET /api/v1/inventory/reconciliations/:runId` (detail, API-14)

- `runId` wajib UUID; jika tidak, 400 `INVALID_RUN_ID`.
- Query `cursor` (base64url dari `{ m: material_id }`) dan `limit` (1–200, bawaan 50). Nilai tidak valid menghasilkan 400 `INVALID_RECONCILIATION_QUERY` atau `INVALID_CURSOR`.
- Run yang tidak ada menghasilkan 404 `NOT_FOUND`.
- Lines diurutkan menurut `material_id` dan dipaginasi dengan cursor material.

Bentuk `data` respons 200:

```json
{
  "run_id": "<uuid>", "stock_snapshot_id": "<uuid>", "count_session_id": "<uuid>",
  "rule_version": "uji-engine/proposed-0.1", "created_at": "<ISO-8601 UTC>",
  "lines": [
    { "material_id": "<uuid>", "material_code": "<kode> | null", "material_name": "<nama> | null", "status": "DISCREPANCY", "variance": "-10.000000",
      "stock_line_id": "<uuid> | null", "count_line_id": "<uuid> | null" }
  ],
  "next_cursor": "<string> | null",
  "data_status": "UJI",
  "contract_status": "PROPOSED"
}
```

Catatan pengamatan: query detail membaca `import_batches.mode`, tetapi tidak memfilter atau menolak berdasarkan nilai itu. Saat ini run hanya dapat dibuat dari batch UJI, karena API-13 menolak mode selain UJI. Apakah detail perlu menolak mode secara eksplisit belum ditetapkan dan tidak diubah di sini.

## 5. Sifat penyimpanan histori

- Run dan line hanya ditulis melalui `INSERT` pada API-13. Di `apps/api` tidak ada pernyataan `UPDATE` atau `DELETE` untuk `reconciliation_runs` maupun `reconciliation_lines`.
- `reconciliation_lines.run_id` memakai `ON DELETE CASCADE`. Snapshot, sesi hitung, pembuat, dan baris sumber memakai `ON DELETE RESTRICT`.
- Status line dibatasi CHECK pada enam nilai (`MATCHED`, `DISCREPANCY`, `COUNT_MISSING`, `NOT_COUNTED`, `STOCK_MISSING`, `UOM_MISMATCH`). `variance` hanya terisi untuk `MATCHED`/`DISCREPANCY`.
- Satu line per `(run_id, material_id)` (constraint `uq_reconciliation_lines_material`).

## 6. Bukti tes

| Tes | Jenis | Yang dibuktikan |
| --- | --- | --- |
| `apps/api/src/tests/reconciliation-routes.test.ts`, blok "UC-13 riwayat run rekonsiliasi: daftar dan detail (respons positif)" | Unit (pool palsu) | Bentuk respons daftar dan detail, urutan dan cursor, filter gudang dan mode, akses `WAREHOUSE`/`MANAGEMENT`, penolakan ACTUAL, gudang lain, role tanpa UC-13, dan run tidak ada |
| `tests/integration/reconciliation-runs.postgres.test.ts` | PostgreSQL, opt-in `SIRIS_RUN_PG_IMPORT_TESTS=true` | Header run, `rule_version` sama dengan respons, tautan line ke `stock_line`/`count_line`, run kedua tidak mengubah run pertama, daftar memuat keduanya dengan urutan terbaru lebih dulu |
| `apps/web/src/tests/ReconciliationPreviewPage.spec.ts` | Unit web | Halaman memuat opsi, menyimpan run, dan menampilkan riwayat tersimpan |

Tes PostgreSQL bersifat opt-in dan tidak berjalan pada `npm test` bawaan. Hasil run lokal dicatat pada deskripsi pull request, bukan di dokumen ini.

## 7. Keputusan yang masih terbuka (tidak diputuskan di dokumen ini)

- **D-05:** apakah input identik (snapshot, sesi hitung, rule, scope) memakai ulang run yang ada. Kode saat ini selalu membuat run baru untuk Idempotency-Key baru; Idempotency-Key yang sama hanya memutar ulang respons.
- **D-06:** bagaimana memilih run "terbaru" bila ada beberapa run untuk cakupan yang sama. Daftar hanya mengurutkan menurut `created_at DESC, id DESC`; tidak ada konsep latest run.
- Filter periode final, total jumlah data, dan kebutuhan detail untuk `MANAGEMENT` di luar yang sudah ada mengikuti keputusan PM dan [DOC-09](09_API_SPECIFICATION.md).
