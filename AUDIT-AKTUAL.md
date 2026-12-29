# Audit aktual SIRIS

## 1. Ringkasan audit

| Atribut | Bukti |
|---|---|
| Snapshot yang diperiksa | `development` lokal, `b245d69`, 21 Desember 2026 WIB. Working tree bersih sebelum audit. Pada ref lokal, branch tiga commit di depan `origin/development` (`c604941`). Status publik bukan bagian dari pengujian ini. |
| Cakupan | Seluruh 16 use case, layar pendukung, route API, akses dan scope, impor dan penyimpanan, rumus KPI, PostgreSQL, evidence, audit dan lineage, pengujian serta kesiapan UJI. |
| Lingkungan | Node.js `24.21.0`, npm `11.19.0`, PostgreSQL `18.6` Postgres.app. Semua uji DB memakai cluster disposable di loopback dan storage sementara. |
| Posisi bisnis | SIRIS menyajikan monitoring supplier, perbandingan persediaan dan penelusuran sumber sebagai aplikasi pendamping Erasoft. Hasil rekonsiliasi membantu investigasi dan keputusan operasional. Saldo ERP, alokasi, reservasi, pengadaan, dan pergerakan stok tetap berada pada proses sumber. |
| Pemisahan mode | `UJI` untuk simulasi dan acceptance teknis. `ACTUAL` tertutup. Status kosong, tidak sebanding, tidak terhitung, dan sumber tidak tersedia dipertahankan sebagai keadaan berbeda. |
| Temuan utama | Suite opt-in menemukan kegagalan fixture upgrade legacy setelah seed demo baru menambah cutoff. Fresh install, no-op rerun dan fixture backup/restore mempunyai bukti tersendiri. Penutupan rilis produksi tetap bergantung pada sumber ACTUAL, bukti keamanan dan persetujuan pemilik proses. |
| Jenis perubahan | Audit dokumentasi. Pemeriksaan meliputi kode, kontrak, dokumen kebutuhan, pengujian lokal dan hasil eksekusi baru. Temuan diberi derajat bukti dan batas lingkup. |

Sumber primer dalam urutan penggunaan audit ini adalah [kode API](apps/api/src), [kode web](apps/web/src), [migrasi DB](database/migrations), [kontrak API v1](docs/backend/SIRIS_BACKEND_API_CONTRACT.md), [PRD](development-docs/03_PRODUCT_REQUIREMENTS_DOCUMENT.md), [SRS](development-docs/04_SOFTWARE_REQUIREMENTS_SPECIFICATION.md), [RBAC dan business rules](development-docs/05_BUSINESS_RULES_RBAC.md), [kontrak data](development-docs/08_DATA_CONTRACT_IMPORT_SPECIFICATION.md), [Review V2](development-docs/SIRIS_BACKEND_BUSINESS_REVIEW_V2.md), [spesifikasi backend](development-docs/SIRIS_FINAL_BACKEND_SPEC.md), [implementation state](docs/backend/SIRIS_IMPLEMENTATION_STATE.md), serta [traceability sebelumnya](docs/backend/SIRIS_FINAL_REQUIREMENT_TRACEABILITY.md). `AGENTS.md` berlaku. `/areas/siris.md` dan `areas/siris.md` tidak ditemukan pada jalur yang diperiksa.

**Cara membaca status.** `PASSED UJI` berarti skenario yang disebut telah dijalankan dengan data sintetis dan hasil yang tercatat. `PARTIAL` berarti kemampuan yang diuji memiliki batas atau verifikasi tambahan terbuka. `BLOCKED` berarti perlu prasyarat di luar implementasi sekarang. `NOT VERIFIED` berarti belum ada eksekusi atau bukti untuk klaim tersebut. Bukti fisik, definisi resmi KPI, dan persetujuan pengguna dinilai terpisah dari hasil teknis.

## 2. Arsitektur, permukaan aplikasi dan alur data

| Lapisan | Implementasi dan tanggung jawab |
|---|---|
| Web | Vue 3, Vue Router, TypeScript, Vite, CSS dan token desain. `router/index.ts` memasang `AppShell`. `shared/access` membentuk navigasi dan izin aksi UJI. `session-context.ts` menyimpan akun dan gudang aktif. Komponen memakai state lokal, composable, dan `shared/api/client.ts`. |
| Transport | Browser memakai origin frontend, cookie dan CSRF. Vite mem-proxy jalur API pada dev. Client memvalidasi base URL, mengambil correlation ID, membedakan JSON/berkas, menormalkan error, meneruskan timeout 30 s dan `AbortSignal`. Scope berubah membatalkan request atau membuang respons lama lewat composable yang mengelolanya. |
| API | Express dan Zod. `app.ts` memasang CORS allowlist, request correlation, logger, JSON parser, router, dan error handler. `routes/index.ts` menempatkan liveness/readiness serta `/api/v1`. `v1.routes.ts` menghubungkan modul berdasarkan use case. Schema input aktual berada pada route dan validator terkait. |
| Domain | Modular monolith. Import staging, validator, writer, inbound assessment, reconciliation pair resolver/engine, evidence job dan metric projector merupakan modul dalam proses API yang sama. Fungsi assessment dan perhitungan domain menerima data eksplisit. |
| Persistensi | PostgreSQL lewat `pg`. Repository mengikat query pada gudang, mode, jenis dan relasi objek sesuai domain. FK, unique index, check constraint, dan transaksi mempertahankan integritas. Evidence memakai storage privat dan baris job database. |
| Kontrak bersama | `packages/contracts` menyimpan tipe lintas aplikasi. Banyak DTO domain juga dibentuk langsung pada route dan memakai tipe lokal di frontend. Sinkronisasi tetap memerlukan pengujian integrasi dan pemeriksaan kontrak, karena tipe TypeScript tidak memvalidasi payload runtime dengan sendirinya. |
| Aliran lintas UC | Berkas → batch → raw/normalized row → preview revisi → commit → domain row → assessment/run → halaman evaluasi → audit dan evidence yang memiliki relasi aktual. `COMMITTED` menyatakan transaksi disimpan. Kelengkapan dunia nyata tetap memerlukan bukti coverage sumber. |
| Runtime | Health `GET /health` dan `/api/v1/health` untuk proses. `GET /ready` memeriksa database, schema yang diperlukan serta storage jika UJI aktif. Server menangani fatal startup dan signal shutdown, menghentikan worker dan pool dengan batas waktu. `GET UNMATCHED 404` berarti path tidak cocok dengan route/backend yang menerima request. `ERR_CONNECTION_REFUSED` adalah browser tidak menemukan listener pada tujuan. `EVIDENCE_MAINTENANCE_UNAVAILABLE` berasal dari kegagalan tick worker yang dapat mencakup DB atau storage dan hanya memiliki kode generik. |

Sumber [frontend router](apps/web/src/router/index.ts), [API client](apps/web/src/shared/api/client.ts), [Vite proxy](apps/web/vite.config.ts), [app API](apps/api/src/app.ts), [router v1](apps/api/src/routes/v1.routes.ts), [server](apps/api/src/server.ts), [readiness](apps/api/src/controllers/health.controller.ts), dan [runtime evidence](apps/api/src/modules/evidence/evidence-runtime.ts).

### 2.1 Identitas, waktu, angka, cursor dan kontrak umum

- Referensi bisnis tetap dipakai ketika tersedia. UUID merupakan identifier penyimpanan dan akses. Tampilan mengganti UUID/hash yang ditemukan pada teks dengan bentuk pendek seperti `REF-000101` dan beberapa label domain seperti `BAT-…`, `SNP-…`, `SES-…`. Sufiks pendek bisa sama untuk dua objek. Detail, request, filter ID teknis dan relasi tetap gunakan identitas penuh dari API. Format tampilan tidak mengubah data.
- Business date menggunakan `Asia/Jakarta`, string `YYYY-MM-DD`. Event inbound mempunyai waktu ber-offset dengan presisi sampai mikrodetik. Hari `as_of` meliputi event sampai sebelum tengah malam WIB berikutnya. Perubahan yang tercatat belakangan dapat memengaruhi query historis live karena event-time dievaluasi dari data yang kini tersedia. Writer inbound menyimpan kode material/supplier dan nama supplier yang tersedia pada saat impor. Baris legacy dan referensi dari domain lain bergantung pada proyeksi masing-masing. Reproduksi persis evaluasi KPI terbit masih memerlukan manifest publikasi.
- Nilai kuantitas dinormalisasi sebagai string desimal. Arithmetic inti memakai `BigInt` dengan skala 6. Input utama `NUMERIC(20,6)` dan variance inventory `NUMERIC(21,6)`. `null` tetap observasi/hasil tidak tersedia. Zero yang benar dan persentase dengan pembilang nol serta denominator positif adalah hasil sah. UOM berbeda dikelompokkan terpisah. UI memformat hasil untuk dibaca, sedangkan perhitungan bisnis utama berada di backend.
- Pagination riwayat inbound/run mengirim cursor versi yang terkait scope/filter dan key pembeda unik. Cursor bersifat opaque, gunakan `next_cursor` bersama filter yang melahirkannya. Query metrik yang menggunakan `page/limit` tetap menggunakan scope di server. Perubahan gudang mengosongkan data, pilihan dan cursor yang terkait.
- Keberhasilan bisnis REST umumnya `{ data, meta: { correlation_id } }`. Error memakai kode, pesan, dan correlation ID. Liveness/readiness memiliki perilaku probe sendiri. `202` berarti diterima atau instruksi pemulihan diberikan, status akhir harus dicek. `201` berarti objek baru. `200` dapat berarti baca, hasil durable, atau replay sesuai endpoint. `204` digunakan logout.

Sumber [display formatter](apps/web/src/shared/display/format.ts), [business time](apps/api/src/shared/business-time.ts), [inbound time](apps/api/src/modules/inbound/inbound-time.ts), [decimal](apps/api/src/shared/quantity.ts), [cursor](apps/api/src/shared/cursor.ts), [kontrak v1](docs/backend/SIRIS_BACKEND_API_CONTRACT.md).

### 2.2 Role, akses dan layar pendukung

| Role UJI | Halaman bisnis | Mutasi |
|---|---|---|
| Purchasing | UC-01, 02, 04, 05, 06, 07, 08 | EXPECTED dan COMMITMENT, termasuk tindakan UC-16 untuk batch sendiri. |
| Warehouse | UC-03, 04, 05, 07, 09, 10, 11, 12, 13, 14, 15 | RECEIVING, STOCK, COUNT, evidence dan rekonsiliasi. Pembacaan umum tetap scoped. |
| Production | UC-06 | Baca demand WO. |
| Management | UC-08, 13, 14 | Baca metrik pemantauan dan riwayat rekonsiliasi. |

- **Login `/login`.** Form mengirim username/password ke `POST /api/v1/auth/login`. Origin trusted, sesi `HttpOnly`, dan cookie CSRF untuk mutasi. `GET /api/v1/auth/session` memulihkan role dan assignment dari sesi server. `POST /api/v1/auth/logout` mencabut sesi. Status 401 membantu UX sesi kedaluwarsa. Role dan warehouse pemberian server merupakan basis izin.
- **Beranda `/`.** Menampilkan gudang dan mode aktif, pintasan yang diizinkan, ringkasan masing-masing domain yang role boleh baca serta pilihan tanggal evaluasi. Endpoint dipanggil sesuai role, dengan keadaan loading, kosong, error per sumber dan hasil parsial. Ringkasan tidak menggabungkan beberapa gudang. Detail UC menangani periode dan eligibility yang lebih spesifik.
- **Shell.** Pilihan gudang dari assignment, navigasi role dan halaman forbidden/not-found menjaga UX. Sidebar dan route guard memfilter UI. API melakukan authorization ulang hingga repository pada setiap request yang relevan. `IntegrationStatusPage.vue` ada sebagai source file, tidak terlihat sebagai route bisnis aktif di `router/index.ts` pada snapshot ini.
- **Perlindungan request.** Scope meliputi gudang, mode dan izin pada relasi objek. Banyak mutasi DB mengambil share lock assignment sebelum perubahan, mengurangi risiko permission berubah di tengah transaksi. `warehouse_id` asing biasanya `403`. Objek nested yang di luar scope biasanya `404`, bentuk spesifik mengikuti route. Mode tertutup dilaporkan sebagai `SOURCE_NOT_AVAILABLE` atau `MODE_NOT_ENABLED` tergantung domain. Route autentikasi, 401, 403, CSRF dan session revocation mendapat bukti dari unit/test integrasi dan browser UJI.

Sumber [matriks UI](apps/web/src/shared/access/access-matrix.ts), [auth middleware](apps/api/src/auth/auth.middleware.ts), [scope backend](apps/api/src/auth/data-scope.ts), [route auth](apps/api/src/auth/auth.routes.ts), [Beranda](apps/web/src/pages/HomePage.vue), [frontend guard](apps/web/src/router/access-guard.ts).

## 3. Kontrak unggah yang berlaku pada snapshot ini

### 3.1 Kolom CSV/XLSX per menu

| Menu dan jenis | Kolom wajib pada baris header | Tambahan yang diterima dan makna |
|---|---|---|
| Impor Pesanan Masuk · `EXPECTED` | `source_ref`, `material_code`, `supplier_code`, `uom`, `requested_date`, `expected_quantity` | `release_date` opsional. `po_ref` dan `line_ref` dilewati oleh adapter tabular. Grain line/schedule dibawa oleh `source_ref`. |
| Impor Jadwal Pemasok · `COMMITMENT` | `inbound_source_ref`, `event_ref`, `event_type`, `promised_date`, `event_at` | `event_type` hanya `INITIAL` atau `CHANGE`. `INBOUND_REF` merupakan alias. `event_ref` merupakan identitas histori janji. |
| Impor Penerimaan · `RECEIVING` | `inbound_source_ref`, `event_ref`, `received_quantity`, `uom`, `received_at`, `is_closing`, `closing_reference` | Header `closing_reference` wajib. Nilai kosong sah untuk penerimaan biasa, wajib pada closing. Koreksi memakai `supersedes_event_ref` dan `correction_event_at`, dan menjaga occurrence/UOM/relasi target. |
| Impor Stok Sistem · `STOCK` | `material_code`, `uom`, `system_quantity` | `KODE BARANG`, `SATUAN`, `QTY AKHIR` sebagai alias. `available_quantity` atau `QTY TERSEDIA` opsional dan informasional. Kolom opname memicu error petunjuk pemilihan menu. Kolom lain yang bukan saldo/satuan/kode/available dilewati oleh adapter STOCK. |
| Impor Hasil Opname · `COUNT` | `material_code`, `uom`, `is_counted`, `physical_quantity` | `COUNT_STATUS` alias `is_counted`. `COUNTED`/`NOT_COUNTED` diterima untuk status. Baris belum dihitung memerlukan sel quantity kosong atau `NULL`, sedangkan counted memerlukan kuantitas, termasuk nol. |

- CSV UTF-8, delimiter koma atau titik koma berdasarkan header, opsi baris Excel `sep=,` atau `sep=;`. Baris kosong disaring. Koma desimal dinormalisasi hanya pada CSV delimiter titik koma dan bentuk angka yang didukung. Hindari pemisah ribuan. Field text ditrim. Nama header tidak sensitif huruf besar/kecil, alias dikanonisasi lebih dahulu, dan header ganda setelah normalisasi ditolak.
- XLSX membaca worksheet dari `xl/worksheets/sheet1.xml`, dengan nilai string inline dan shared strings sesuai parser. Header perlu menjadi baris nonkosong pertama. Simpan identitas, tanggal ISO, dan waktu ber-offset sebagai teks literal agar automatic formatting Excel tidak mengubah makna. Parser membaca nilai sel yang tersimpan, tidak menerjemahkan serial tanggal, style/zero-padding, atau menghitung formula. Format biner `.xls` dan pemilihan worksheet arbitrer belum disediakan. JSON `proposed-0.1` digunakan untuk fixture UJI dan memvalidasi metadata, jenis, component serta nomor baris.
- Business date `YYYY-MM-DD`. `event_at`, `received_at`, dan `correction_event_at` memakai timestamp ISO dengan zona (`Z` atau offset seperti `+07:00`). `inventory_basis.effective_at` menerima UTC `Z` dan dikanonisasi ke enam digit pecahan. Isian flag menerima TRUE/1/YA/YES atau FALSE/0/TIDAK/NO. Kuantitas wajib string desimal setelah normalisasi, skala maksimal enam dan range sesuai domain. Nilai receiving, expected dan COUNT nonnegatif. STOCK boleh negatif sebagai fakta saldo sumber. Hanya field nullable yang menerima kosong/`NULL` sesuai adapter/schema.
- Staging multipart menerima satu `file` dan satu field JSON `metadata`, yang membawa `kind`, `warehouse_id`, `mode=UJI`, `contract_version`, `source_name`, dan `source_reference`. `source_timezone` opsional. `cutoff_id` wajib untuk STOCK/COUNT. Deklarasi basis inventory dapat berasal dari kontrak fixture atau metadata unggahan yang disusun UI. Tanpa deklarasi basis yang valid, batch dapat tersimpan sebagai observasi UJI, tetapi tidak otomatis eligible untuk UC-12. URL/base API tidak perlu ditulis ke file impor.
- `is_closing=true` mewajibkan `closing_reference`. Koreksi mempertahankan histori semula. `is_counted=false` hanya cocok dengan `physical_quantity=null`. Duplicate material dalam batch STOCK/COUNT ditahan pada business validation walau fisik DB mempertahankan legacy multi-UOM. Untuk XLSX campuran dan CSV gabungan, pisahkan file STOCK dan COUNT berdasarkan jenis yang dipakai.
- PDF/JPG/PNG untuk menu evidence memakai kontrak terpisah `multipart file + stock_line_id`, batas 5 MiB, dan validasi backend. File evidence tidak diunggah melalui kelima menu impor.

Sumber [schema normalized](apps/api/src/modules/import-validation/normalized-row-schemas.ts), [adapter tabular](apps/api/src/modules/imports/tabular-source-adapter.ts), [schema stage](apps/api/src/modules/imports/staging-contract.ts), [fixture parser](apps/api/src/modules/imports/fixture-source-adapter.ts), [panduan tim](development-docs/LOCAL_UJI_GUIDE.md), [policy evidence](apps/api/src/modules/evidence/evidence-policy.ts).

### 3.2 Siklus bersama UC-16

1. Pilih jenis, gudang dan berkas. Untuk inventory pilih cutoff dan deklarasi basis sesuai skenario. Upload menghasilkan batch `STAGED` dan informasi sumber. Data staged belum tersedia sebagai domain record.
2. Validasi schema, referensi master, business key, event ordering, scope, quantity/UOM, aturan dataset dan konflik committed. Preview menyimpan revision, issue severity, rules version, ringkasan, expiry dan dependency fingerprint. Perubahan referensi relevan atau referensi yang sebelumnya absen dapat membuat preview stale. Perubahan yang tidak bergantung pada batch seharusnya tidak membatalkannya.
3. `VALID` berarti error nol. `INVALID` dapat ditampilkan walaupun status fisik DB `VALIDATED` untuk menyatakan preview sudah pernah dijalankan. UI memisahkan error pemblokir dan warning, serta mengikat acknowledgment ke warning set dan revisi. `warning_set_hash` mencakup seluruh set sehingga lebih dari 100 warning bisa diakui secara sah.
4. Commit menerima fingerprint dan key tetap. Server memvalidasi scope, state, TTL, rules, stale dependencies dan warning acknowledgment kembali, mengambil lock domain lalu menulis domain facts, success audit serta hasil idempotency satu transaksi. Replay sah membaca hasil tahan lama. Payload lain memakai key yang sama menghasilkan konflik. Key berbeda tetap tunduk ke domain uniqueness.
5. Jika outcome tidak pasti atau koneksi putus, status recovery membedakan operasi durable dan perlu tindakan. Key untuk percobaan identik dipertahankan. Pada `PREVIEW_STALE`/`PREVIEW_CHANGED`, validasi ulang dengan review serta acknowledgment baru bila perlu. Batch pending yang masih sesuai status boleh dibatalkan dengan alasan. Pembatalan tidak tersedia untuk batch `COMMITTED`.

| API v1 | Pemakaian |
|---|---|
| `GET /imports` | Riwayat batch owner, gudang dan jenis. Limit 1–50. |
| `POST /imports` | Stage satu file, HTTP 201 baru atau 200 replay. UUID `Idempotency-Key` dapat disertakan. |
| `POST /imports/:batchId/validation`, `GET /imports/:batchId/preview` | Buat atau baca preview persisted, `preview_revision_id`, `fingerprint`, `warning_set_hash`, issue, expiry dan summary. |
| `POST /imports/:batchId/commit` | UUID `Idempotency-Key`, `preview_fingerprint`, `warning_set_hash` bila wajib. Bentuk legacy `acknowledged_warnings` masih dibaca sesuai kontrak. |
| `GET/POST /imports/:batchId/recovery` | Status dan `allowed_actions`, `QUERY_STATUS`, `REVALIDATE`, `VALIDATE` atau `NEW_UPLOAD` sesuai state. POST wajib key. `202` memungkinkan instruksi dikembalikan tanpa mutasi. |
| `POST /imports/:batchId/cancellation` | Alasan 1–500 karakter. Ubah batch eligible ke `CANCELLED`. |

Sumber [ImportWorkflowPanel](apps/web/src/components/patterns/ImportWorkflowPanel.vue), [route impor](apps/api/src/modules/imports/imports.routes.ts), [preview service](apps/api/src/modules/imports/import-preview.service.ts), [dependency lookup](apps/api/src/modules/imports/import-dependencies.ts), [validator](apps/api/src/modules/import-validation/validation-service.ts), [commit](apps/api/src/modules/imports/domain-commit.ts), [writer](apps/api/src/modules/imports/domain-writers.ts), [recovery](apps/api/src/modules/imports/recovery.ts), [preview revisions 020](database/migrations/020_import_preview_revisions.sql).

## 4. Audit 16 use case

Endpoint di bawah berada pada prefix `/api/v1`. Tes yang dicantumkan menunjukkan tempat assertion. Ringkasan eksekusi baru berada pada bagian 9. Untuk detail langkah dan fixture per skenario, lihat [acceptance Phase 11](docs/backend/SIRIS_PHASE_11_ACCEPTANCE.md) dan [skrip browser](apps/web/tests/backend-v1.smoke.mjs).

### UC-01 — Impor Pesanan Masuk · Purchasing

- **Nilai bisnis.** Membuat baseline pesanan yang perlu ditindaklanjuti sehingga kebutuhan pembeli tetap dapat dibandingkan dengan janji dan penerimaan.
- **Frontend.** `/inbound/import-reference`, `ExpectedImportPage.vue`. Pilih file EXPECTED di gudang aktif. Periksa kolom wajib, baris, tanggal, validitas dan masalah, lalu simpan jika eligible. Riwayat batch membantu recovery. Gudang dan mode mengikuti sesi.
- **Backend dan data.** Pipeline `/imports` untuk `EXPECTED`. `domain-writers.ts` menyelesaikan material dan supplier pada mode yang benar lalu menyimpan ke `inbound_references` dengan `source_row_id`, `requested_date`, quantity, UOM dan release bila tersedia. Scope unik `(warehouse_id, mode, source_ref)`. Kode material/supplier dan nama supplier yang tersedia disimpan saat impor oleh writer baru. Data lama bergantung pada lineage yang tersedia. Material code atau nomor PO saja tidak menjadi agregator.
- **Aturan/hasil.** `requested_date` tetap baseline. Duplikat/identitas atau referensi tidak valid ditolak. `source_ref` terdiri dari identitas line/schedule yang harus datang dari sumber atau fixture. Release kosong diperbolehkan untuk operasional UJI, tetapi membatasi metrik lead. Expected zero dapat masuk sebagai data UJI dan dikeluarkan dari denominator quantity KPI yang mensyaratkan expected positif.
- **Bukti.** Browser mengunggah XLSX, preview, commit dan negative entries. `tabular-import.postgres.test.ts`, `domain-commit.postgres.test.ts`, `import-preview.postgres.test.ts`. Grain line/schedule ACTUAL tetap keputusan sumber.

### UC-02 — Impor Jadwal Pemasok · Purchasing

- **Nilai bisnis.** Menjelaskan perbedaan tanggal kebutuhan, janji pertama, janji terbaru dan rekam perubahan untuk diskusi supplier.
- **Frontend.** `/inbound/import-commitment`, `CommitmentImportPage.vue`. Unggah `INITIAL` dan `CHANGE` yang menunjuk `source_ref` EXPECTED. Review masalah lalu simpan. Janji awal/efektif dan event dilihat dari riwayat dan metrik, bukan diubah lewat edit tanggal pesanan.
- **Backend dan data.** `COMMITMENT` → `commitment_events` terhubung ke inbound dan dari staging row. Event unik per inbound, partial unique menjaga satu INITIAL. CHANGE perlu INITIAL yang sah, sequence visible, serta aggregate tetap OPEN. Ordering event-time dengan tie-breaker stabil. Historical `as_of` menyaring event di masa depan. Aturan writer bersama lock inbound mencegah commitment biasa setelah FINAL, termasuk event backdated.
- **Rumus.** Original = satu INITIAL sah yang visible. Effective = CHANGE sah terakhir yang visible, atau INITIAL jika belum ada CHANGE. Tanpa histori valid hasil commitment unavailable. Requested date tetap independen. S-CHANGE menghitung event CHANGE sah pada periode.
- **Bukti.** Browser memakai EXPECTED, INITIAL, CHANGE dan memeriksa history/metrics. `domain-commit.postgres.test.ts`, `inbound-exception.test.ts`, `evaluation-metrics.test.ts`. Bukti persetujuan definisi effective commitment untuk KPI delivery ACTUAL masih diperlukan.

### UC-03 — Impor Penerimaan Barang · Warehouse

- **Nilai bisnis.** Melihat realisasi parsial, revisi histori, penutupan administratif dan selisih final yang bisa ditindaklanjuti.
- **Frontend.** `/inbound/import-receiving`, `ReceivingImportPage.vue`. Impor receiving biasa, correction, atau closing memakai format yang sama dengan isi kolom berbeda. Validasi backend menjelaskan referensi tidak sah atau inbound sudah ditutup. Histori memperlihatkan status aktif/superseded. Tidak ada aksi reopen.
- **Backend dan data.** `receiving_events` terhubung ke inbound dan staging row. `event_ref` unik per inbound. Constraint membatasi satu closing dan satu successor pada target correction dalam inbound yang sama. Correction harus menunjuk receipt aktif yang sah, occurrence dipertahankan, waktu correction dibaca tersendiri, dan closing tidak direvisi melalui correction biasa. Writer mengunci inbound yang sama dengan commitment dan memeriksa ulang chronology. Closing marker dengan quantity nol berfungsi sebagai penanda administratif. Jika closing juga membawa receipt, kuantitas dihitung sekali.
- **Rumus.** `observed = Σ quantity receipt aktif` per UOM. `remaining = max(expected − observed, 0)` ketika comparable dan observasi tersedia. Pada contoh 100 dan 40, OPEN mempunyai progress parsial dan sisa 60. Dengan closing sah menjadi FINAL SHORT jika 40 tetap kuantitas aktif. Koreksi 8 → 10 membuat aktif 10. Hasil historis sebelum waktu correction tetap 8. Quantity mismatch dan status lifecycle independen dari waktu.
- **Bukti.** Browser menguji XLSX RECEIVING parsial, correction, closing dan rejection sesudah FINAL. DB menguji concurrency dan rollback. Lihat `receiving-import.test.ts`, `recovery-inbound.postgres.test.ts`, `domain-commit.postgres.test.ts`, [assessor](apps/api/src/modules/inbound/inbound-assessment.ts) dan [guard 021](database/migrations/021_uji_inbound_lifecycle.sql). Physical delivery masih `UNKNOWN`.

### UC-04 — Keterlambatan dan Selisih Penerimaan · Purchasing, Warehouse

- **Frontend.** `/inbound/exceptions`, `InboundExceptionsPage.vue`. Pilih tanggal evaluasi WIB, baca total inbound unik/kategori, lihat status dan data-quality, lalu buka history terkait. Pencarian dan penyaring temuan berlaku pada hasil yang sudah dimuat. Label UI menyebut batas ini. Total ringkasan tetap cohort server.
- **Backend.** `GET /inbound/exceptions` dengan `warehouse_id`, `mode`, `as_of`, cursor, limit hingga 200. `readInboundEvaluation` membaca referensi dan visible events dengan snapshot database konsisten. `assessInbound` membentuk lifecycle/quantity/time, kemudian `projectInboundException` memproyeksikan temuan. Inbound tanpa observasi dapat memiliki observed quantity nol dengan coverage `UNKNOWN`. Kuantitas pengiriman aktual masih belum diketahui.
- **Rumus.** `OPEN overdue` bila `as_of > requested_date` saat belum closing. `FINAL time` memakai tanggal closing WIB dibanding effective commitment dengan label `CLOSING_PROXY`. Tanpa commitment status `UNKNOWN`. FINAL comparable menjadi mismatch bila `observed ≠ expected`. NOT_COMPARABLE tetap bisa punya time exception. Distinct total menghitung union inbound yang memiliki temuan operasional, bukan jumlah kategori. Kualitas data dilaporkan terpisah, legacy comparable-only summary tetap tersedia sesuai kontrak.
- **Bukti.** Browser mencocokkan exception/notice dan tautan histori, termasuk masalah yang berbeda per dimensi. `inbound-exception.test.ts`, `InboundExceptionsPage.spec.ts`, `inbound-notification.postgres.test.ts`. Tempat implementasi [exception route](apps/api/src/modules/exception/inbound-exception.routes.ts), [projection](apps/api/src/modules/exception/inbound-exception.ts).

### UC-05 — Pemberitahuan Pesanan Masuk · Purchasing, Warehouse

- **Frontend.** `/inbound/notices`, `InboundNoticesPage.vue`. Tanggal, kategori dan severity disaring sesuai kontrak. Baris punya referensi dan tautan ke histori. Tidak ada status read/unread persisten, push notification, atau aksi eskalasi.
- **Backend.** `GET /inbound/notifications` menggunakan inbound evaluator yang sama dengan UC-04. Kategori `delivery_delay`, `quantity_mismatch`, `open_overdue` dan severity `FINAL`/`OPEN`. `notification_id` stabil menurut identitas temuan. Notification merupakan proyeksi on-read dari state scoped, sehingga refresh tidak membuat event bisnis tambahan. Cursor dan filter dievaluasi bersama.
- **Rumus/batas.** Tidak menjumlahkan raw receipts. Bila satu inbound terlambat dan SHORT, tipe pemberitahuan bisa lebih dari satu. Identitas inbound dan kode temuan mengikatnya pada assessment yang sama. Pengukuran time tetap closing proxy bila final. Bila temuan tidak relevan lagi pada evaluasi, hasil on-read berubah sesuai state.
- **Bukti.** Browser menyaring notification dan mengikuti related inbound. `inbound-notification.test.ts`, `inbound-notification.postgres.test.ts`, `BusinessLists.spec.ts`. [Route](apps/api/src/modules/notification/inbound-notification.routes.ts).

### UC-06 — Kebutuhan Material WO · Purchasing, Production

- **Frontend.** `/materials/work-orders`, `WorkOrdersPage.vue`. Filter referensi work order dan kode material, muat halaman berikutnya, baca required quantity/UOM dan provenance. Menampilkan source unavailable secara berbeda dari daftar kosong. Referensi teknis dipendekkan di layar.
- **Backend.** `GET /materials/work-orders`, gudang dan mode, filter `work_order_ref`, `material_code`, opaque cursor, limit hingga 100. Data berasal dari `work_order_materials` dan master yang scoped. Output `MATERIAL_REQUIREMENT`, `data_status=UJI` dan informasi coverage.
- **Rumus/batas.** Required quantity merupakan observasi kebutuhan dari sumber. WO 30 PCS tetap berarti kebutuhan 30 PCS walaupun suatu snapshot menunjukkan 50 PCS. Tidak ada perhitungan stock available untuk WO, allocation, reservation atau production readiness. ACTUAL membalas `SOURCE_NOT_AVAILABLE` tanpa mengambil fixture UJI.
- **Bukti.** Browser menguji Production, filter, pagination, scope dan tampilan 390 px. `work-order.postgres.test.ts`, `BusinessLists.spec.ts`. [Route](apps/api/src/modules/work-order/work-order.routes.ts), [repository](apps/api/src/modules/work-order/work-order.repository.ts), [schema 016](database/migrations/016_work_order_materials.sql).

### UC-07 — Riwayat Pesanan Masuk · Purchasing, Warehouse

- **Frontend.** `/inbound/history`, `InboundHistoryPage.vue`. Pilih `as_of`, cari referensi, muat halaman, lihat timeline EXPECTED/INITIAL/CHANGE/RECEIPT/CORRECTION/CLOSING serta pilihan inbound yang terkait. Progress menggunakan assessment backend. Status aktif/superseded dan filter direkalkulasi setelah tanggal berubah. Cursor dikirim utuh.
- **Backend.** `GET /inbound/history` dengan scope, `from`, `to`, `as_of`, cursor dan limit maksimum 100. Repository menyatukan sumber dengan event dan mengembalikan waktu occurrence serta recorded time ketika tersedia, relasi correction, lineage, dan tie-breaker. Filtering temporal menggunakan batas akhir eksklusif WIB, urutan presisi mikrodetik, dan cursor v2.
- **Batas histori.** Koreksi hari berikutnya tidak mengganti kondisi sebelum effective correction date pada query saat ini. Late-arriving event yang occurrence-nya lebih lama bisa mengubah hasil live historical query. Availability histori publikasi immutable dan historical legacy yang tidak punya referensi masih bergantung pada data sumber.
- **Bukti.** Browser memeriksa correction dan `as_of`, audit ref dan sesi. `inbound-history.test.ts`, `inbound-routes.test.ts`, `InboundHistoryPage.spec.ts`. [Repository](apps/api/src/modules/inbound/inbound-history.repository.ts) dan [route](apps/api/src/modules/inbound/inbound.routes.ts).

### UC-08 — Kinerja Pemasok · Purchasing, Management

- **Frontend.** `/inbound/metrics`, `SupplierMetricsPage.vue`. Pilih supplier, periode dan as-of, lalu baca nilai, numerator/denominator yang berlaku, eligibility, exclusion, backlog dan informasi data delivery. S-FILL disajikan dengan grouping UOM. Null ditampilkan sebagai belum tersedia. Detail mengaitkan inbound dan event yang sah.
- **Backend.** `GET /inbound/metrics` dengan scope, supplier code opsional, tanggal, `page` dan limit hingga 200. Repository membaca fakta UJI melalui canonical assessment. `evaluateSupplierPerformance` dan register `uji-supplier-evaluation/5` menyediakan basis periode, provenance, as_of, coverage dan batas referensi dalam respons.
- **Aturan.** Quantity cohort berdasarkan FINAL dan tanggal closing WIB, backlog berdasarkan requested date, S-CHANGE berdasarkan waktu event commitment WIB, dan cohort delivery menggunakan completion fisik bila kelak tersedia. `OTD-R`, `OTD-C`, `S-LEAD` tetap unavailable pada runtime UJI tanpa completion fisik berwenang. Rumus lengkap ada pada bagian 5.
- **Bukti.** Browser membandingkan UI/API/DB, memeriksa nilai blocked dan backlog. `supplier-metrics.test.ts`, `evaluation-metrics.test.ts`, `SupplierMetricsPage.spec.ts`. [Metric route](apps/api/src/modules/metrics/metrics.routes.ts), [supplier evaluator](apps/api/src/modules/metrics/supplier-evaluation.ts), [rumus](apps/api/src/features/supplier-metrics/metrics.ts).

### UC-09 — Impor Saldo Stok · Warehouse

- **Frontend.** `/inventory/import-stock`, `StockImportPage.vue`, `ImportWorkflowPanel.vue`, `StockBalancePreview.vue`. Pilih periode, metadata simulasi dan file. Preview membedakan saldo sistem dan tersedia, menunjukkan sumber/revisi, dan mengingatkan basis yang belum lengkap. Daftar periode/kandidat memakai `/inventory/cutoffs` dan `/inventory/snapshots`.
- **Backend.** `STOCK` menulis `stock_snapshots` dan `stock_lines`, satu snapshot per batch dan source row per line. `QTY AKHIR → system_quantity`, `QTY TERSEDIA → available_quantity` independen. QTY AKHIR wajib dan nilai negatif boleh sebagai saldo faktual sumber. Adapter tidak memakai QTY TERSEDIA sebagai fallback. Header dan cells metadata tidak menjadi stock support business row. Stock source revision baru tidak menimpa run atau snapshot historis.
- **Rumus/batas.** Saldo = nilai sumber pada snapshot. Tidak ada penghitungan ulang movement dan writeback. Periode sama tanpa basis waktu/skenario/populasi yang cocok belum menjamin eligible.
- **Bukti.** Browser mengunggah XLSX, pembanding CSV, dan fixture JSON revisi. `tabular-import.postgres.test.ts`, `stock-balance-preview.spec.ts`, `reconciliation-domain.postgres.test.ts`. [Inventory routes](apps/api/src/modules/inventory/inventory.routes.ts), [basis schema](apps/api/src/modules/inventory/inventory-basis.ts).

### UC-10 — Impor Hasil Stok Opname · Warehouse

- **Frontend.** `/inventory/import-count`, `CountImportPage.vue`, `ImportWorkflowPanel.vue`. Pilih cutoff, skenario, population reference dan revisi STOCK yang dipasangkan bila mendeklarasikan basis. Unggah hasil hitung. Review angka nol, belum dihitung, duplicate material, dan warning/error. Daftar kandidat dari `/inventory/count-sessions`.
- **Backend.** COUNT menulis `count_sessions` dan `count_lines`, plus planned material IDs ketika disediakan. `true + 0` adalah counted zero, `false + NULL` belum dihitung, missing row belum ada observasi, dan outside declared population adalah status tersendiri saat evaluasi. Material wajib unique dalam batch baru menurut validator. Legacy multi-UOM tidak dideduplikasi secara diam-diam. Resolver menolak grain ambigu.
- **Rumus/batas.** Quantity fisik tidak diperkirakan dari snapshot. Negative count ditolak. Declared population diperlukan untuk I-COVER yang sah. Population reference untuk pairing tidak membuktikan daftar material yang dihitung sudah diketahui.
- **Bukti.** Browser XLSX COUNT membedakan nol/NULL dan melanjutkan ke rekonsiliasi. `count-contract.test.ts`, `tabular-import.postgres.test.ts`, `reconciliation-domain.postgres.test.ts`. [COUNT contract](apps/api/src/modules/count/count-contract.ts), [writer](apps/api/src/modules/imports/domain-writers.ts).

### UC-11 — Bukti Kartu Stok · Warehouse

- **Frontend.** `/inventory/evidence`, `EvidenceArchivePage.vue`. Pilih **baris STOCK**, pilih file → unggah → lihat status. `201 READY` dan `202 PENDING_FINALIZE` dibedakan. Poll detail sekitar tiap 2 detik hingga 10 percobaan pada siklus otomatis, berhenti di status terminal atau perubahan scope/unmount. Status dapat dimuat ulang. Download UI diaktifkan setelah READY. Retry outcome yang belum jelas mempertahankan operation key sesuai alur.
- **Backend.** `POST /evidence`, `GET /evidence`, `GET /evidence/:evidenceId`, `GET /evidence/:evidenceId/content`, `POST /evidence/cleanup`. Upload satu target `stock_line_id`, UUID key, batas 5 MiB. Target divalidasi melalui stock line → snapshot → batch/warehouse/mode. Backend memeriksa jenis, struktur, ukuran dan checksum di samping MIME atau ekstensi dari client. Key storage dibangkitkan aplikasi, path privat tidak menjadi respons.
- **State.** `UPLOADING` adalah intent internal sebelum penerimaan metadata. Metadata + task + accepted idempotency disimpan atomik. Worker klaim lease, menulis/memeriksa objek di luar transaksi, memverifikasi final, lalu menandai READY dengan fencing. `FAILED` terminal setelah kondisi permanen atau batas retry. `LEGACY_UNVERIFIED` dimigrasi dari evidence lama. Download backend pada jalur legacy harus memverifikasi dan mengonfirmasi READY sebelum mengirim konten. File hilang/rusak atau pending ditolak. Cleanup default ambang 24 jam dan perlindungan lease serta pending job.
- **Batas.** Evidence membuktikan integritas bytes yang disimpan. Kebenaran isi berkas dan kuantitas fisik tidak berasal dari checksum. Tidak ada OCR, malware scan production yang disetujui, public direct URL, atau delete bebas pengguna.
- **Bukti.** Browser memicu 202 dengan koordinasi khusus test runtime, memeriksa pending dan transisi READY, lalu download. DB memeriksa failure/retry, stale worker, access, cleanup dan integrity. `evidence-lifecycle.postgres.test.ts`, `evidence-cleanup.postgres.test.ts`, `EvidenceArchivePage.spec.ts`. [Evidence route](apps/api/src/modules/evidence/evidence.routes.ts), [job](apps/api/src/modules/evidence/evidence-jobs.ts), [cleanup](apps/api/src/modules/evidence/evidence-cleanup.ts), [private storage](apps/api/src/modules/evidence/private-evidence-storage.ts).

### UC-12 — Rekonsiliasi Stok · Warehouse

- **Frontend.** `/inventory/reconcile`, `ReconciliationPreviewPage.vue`. Pilih cutoff atau dua sumber eksplisit yang sah. Baca basis, revision, hasil eligible, fallback, atau alasan tidak dapat dibandingkan. Review total per UOM dan detail line. Save aktif hanya untuk preview eligible dengan `can_commit` dan fingerprint, dan dibatalkan saat input berubah. Setelah committed, buka run yang dikembalikan.
- **Backend.** `GET /inventory/reconciliation` melakukan preview. `POST /inventory/reconciliations` menerima exact `stock_snapshot_id`, `count_session_id`, `pair_fingerprint`, CSRF, dan UUID idempotency key. Resolver membaca batch `COMMITTED` UJI scoped dan mengecek relasi line, cutoff dan basis. Transaksi write reauthorize, mengecek fingerprint dan domain uniqueness `source pair + rule version`, menyimpan immutable run, lines, audit dan replay result.
- **Predikat.** Kedua sumber memakai cutoff `SIMULATED` yang sama dan tipe `UJI_ALIGNED_ON_HAND`. Effective time jatuh pada business date cutoff. Lineage harus scoped dan grain tidak ambigu. Effective time, `scenario_ref`, `population_ref`, serta `STOCK.revision = COUNT.stock_revision` wajib cocok. COUNT memiliki revision sendiri. Pilihan otomatis memakai revisi aktif, melaporkan `AMBIGUOUS_PAIR` jika pilihan lebih dari satu. Explicit cutoff tidak diam-diam turun ke hari lain. Tanpa cutoff eksplisit, fallback lama dapat dipilih dengan tanggal dan indikator dari server. Explicit POST owner-scoped untuk kedua batch.
- **Rumus.** Material diambil dari union sumber dan populasi declared bila ada. `variance = physical_quantity − system_quantity` ketika eligible, UOM sama dan quantity fisik valid. `MATCHED` untuk nol, `DISCREPANCY` untuk nonnol. `UOM_MISMATCH`, `NOT_COUNTED`, `COUNT_MISSING`, `STOCK_MISSING`, `OUTSIDE_COUNT_POPULATION` menyimpan variance NULL. Net, absolute, magnitudo positif/negatif dan count disajikan terpisah per UOM. `PAIR_STALE` membutuhkan preview baru.
- **Bukti.** Browser menguji fingerprint, save dan run historis. DB menguji concurrent POST, scoped replay, immutable run dan eligibility. `reconciliation-engine.test.ts`, `reconciliation-routes.test.ts`, `reconciliation-domain.postgres.test.ts`, `ReconciliationPreviewPage.spec.ts`. Kasus D01/D04 sebelumnya dicatat pada [laporan D01](docs/backend/SIRIS_UJI_D01_INELIGIBLE_BASIS.md). Audit ini memakai dataset sintetis disposable dan tidak membuka database demo yang digunakan anggota. [Pair resolver](apps/api/src/modules/reconciliation/reconciliation-pair.repository.ts), [engine](apps/api/src/modules/reconciliation/reconciliation-engine.ts), [service](apps/api/src/modules/reconciliation/reconciliation.service.ts).

### UC-13 — Riwayat Rekonsiliasi · Warehouse, Management

- **Frontend.** `/inventory/history`, `ReconciliationHistoryPage.vue`. Filter tanggal, muat daftar dan detail berdasarkan run yang dipilih, lanjutkan pagination, lihat kedua sumber, cutoff, version, kondisi sumber, dan line discrepancy. Rute detail terkait dari hasil UC-12/UC-14 memakai identitas run.
- **Backend.** `GET /inventory/reconciliations` dan `GET /inventory/reconciliations/:runId`. Scope dan filter list serta relasi kedua sumber dipastikan di repository. Cursor v2 menggunakan ordering stabil dan `commit_order` bila tersedia. Source lama dapat berstatus superseded sementara fakta run tetap. Historical ordering yang tidak dapat dipastikan tetap diberi batas, khususnya legacy sebelum commit order.
- **Rumus/batas.** Tampilan membaca persisted `reconciliation_lines` dan run summary, tidak me-resolve pasangan terbaru untuk menghitung ulang histori. Hasil lama tetap bisa dipakai untuk investigasi dengan status yang tertera. `SUPERSEDED_SOURCE` bukan sumber KPI current.
- **Bukti.** Browser membuka committed run dan readback dari database. `reconciliation-domain.postgres.test.ts`, `ReconciliationHistoryPage.spec.ts`. [History repository](apps/api/src/modules/reconciliation/reconciliation-history.repository.ts), [urutan commit 017](database/migrations/017_reconciliation_commit_order.sql), [grants 018](database/migrations/018_reconciliation_commit_order_grants.sql).

### UC-14 — Akurasi Persediaan · Warehouse, Management

- **Frontend.** `/inventory/metrics`, `InventoryMetricsPage.vue`. Tampilkan cutoff/period scope, I-VAR per UOM, I-EXACT, I-COVER, I-REPEAT, status eligibility, baris excluded, histori dan tautan run. Filter/detail bisa dipaginasi. Null tidak dirender sebagai 0% dan net zero tetap terpisah dari absolute variance.
- **Backend.** `GET /inventory/metrics`, periode/as_of, `cutoff_ids`, `rule_version`, `search`, status dan pagination. Repository membatasi window sampai 100 cutoff per request, menggunakan pair resolver terhadap sumber aktif, lalu memilih run yang cocok dengan pair/version. Exclusion mencakup unresolved/ineligible/missing run. Ringkasan cohort dan paged detail adalah tingkat informasi berbeda. Detail filtering tidak serta-merta mengubah denominator ringkasan.
- **Aturan.** Variance hanya comparable. I-EXACT mengambil MATCHED atas valid comparisons. I-COVER hanya dari declared population dengan denominator STOCK dalam cakupan. I-REPEAT membutuhkan material dan UOM/basis comparable di cutoff distinct. Dua run di satu cutoff tidak menambah dua longitudinal observations. Rumus dan contoh lihat bagian 5.
- **Bukti.** Browser menguji net 0 KG, absolute 10 KG, dua material selisih, UOM terpisah, I-COVER unavailable bila population absen dan navigasi ke run. `inventory-latest-metrics.test.ts`, `i-var.test.ts`, `evaluation-metrics.test.ts`, `InventoryMetricsPage.spec.ts`. [Repository KPI](apps/api/src/modules/metrics/inventory-metric.repository.ts), [projector](apps/api/src/modules/metrics/inventory-evaluation.ts).

### UC-15 — Riwayat Aktivitas dan Lineage · Warehouse

- **Frontend.** `/audit`, `AuditEventsPage.vue` dan `AuditLineagePanel.vue`. Filter periode/outcome/operation/batch/correlation/entity sesuai kontrol yang tersedia. Lihat actor, waktu, status, referensi ke sumber atau evidence, dan hubungan run ke dua batch. Metadata ditampilkan melalui bentuk yang aman, dan relasi unresolved diberi labelnya.
- **Backend.** `GET /audit/events`, `/audit/events/:eventId`, `/audit/lineage`. Query list dapat memakai cursor atau offset sesuai kontrak, dengan filter tambahan reason code dan entity. Lineage menerima tepat satu `batch_id`, `run_id`, `evidence_id` dan menelusuri objek scoped sampai asosiasi dan source row yang ada. Rekonsiliasi memakai asosiasi STOCK dan COUNT, bukan satu batch yang dipilih arbitrer. Audit DTO menyeleksi metadata aman dan tidak mengembalikan lokasi privat.
- **Semantik.** Success DB-only ada di transaksi domain, rollback menghapus success, replay sah tidak menggandakan business success. Failure dan aktivitas pending dibedakan. Actor sistem tetap dicatat sebagai sistem. `audit_event_batches` untuk asosiasi multi-batch, legacy belum terpetakan menghasilkan `UNKNOWN`. Append-only pada operasi aplikasi bergantung pada privilege/guard, administrator database memiliki batas akses berbeda. Lineage hasil KPI live belum setara dengan reproduksi persis publikasi historis.
- **Bukti.** Browser menguji audit berfilter, akses sesuai scope dan dua source batch. DB menguji lineage, association lama dan audit atomik. `audit-lineage.postgres.test.ts`, `audit-repository.test.ts`, `AuditEventsPage.spec.ts`. [Audit route](apps/api/src/modules/audit/audit.routes.ts), [event repository](apps/api/src/modules/audit/audit-events.repository.ts), [lineage repository](apps/api/src/modules/audit/audit-lineage.repository.ts).

### UC-16 — Validasi Data Impor · Purchasing, Warehouse

- **Frontend.** Dipanggil dari lima menu impor melalui satu panel bersama. Tidak ada menu keenam. Pengguna meninjau isu per source row, grouping warning, expiry/masa berlaku, dan melakukan commit atau recovery ketika eligible. Status invalid dan stale mempunyai aksi yang sesuai. Loading dan disabled state menahan double click.
- **Backend.** Rangkaian `/imports` pada bagian 3.2. Parser memeriksa bentuk, validator memeriksa invariant dan referensi, writer menegakkan lagi aturan kritis dalam transaksi, constraint menjadi pengaman terakhir. Rules version `siris-uji-import/4`, preview revision dan scope terikat pada fingerprint. Hasil recovery revision dapat dipersist atomik dengan idempotency outcome.
- **Perilaku buruk yang ditolak.** Header kurang, kolom ganda, file salah jenis, cross-scope, duplicate event/material, reference tidak sah, numerik di luar limit, preview lama, acknowledgement tidak cocok, commit pada state invalid. `UNKNOWN` outcome ditanya ulang sebelum tindakan yang bisa menggandakan mutasi.
- **Bukti.** Browser kelima XLSX, invalid, duplicate, stale/revalidation, scope dan commit. Pengujian >100 warning, relevant/unrelated dependencies, rollback dan replay tersedia pada DB suite. `import-preview.postgres.test.ts`, `tabular-import.postgres.test.ts`, `import-validation.test.ts`, `UjiInboundImportPage.spec.ts`.

## 5. Rumus, denominator dan interpretasi laporan

### 5.1 Supplier

| Kode | Formula/basis yang dimaksud | Sumber dan eligibility | Perilaku runtime UJI |
|---|---|---|---|
| `OTD-R` | `jumlah completion fisik ≤ requested date ÷ jumlah FINAL eligible dengan bukti completion dan requested date × 100%`. | EXPECTED ditambah completion fisik berwenang. Periode completion. | `null`, `insufficient_data`, sumber fisik belum tersedia. |
| `OTD-C` | Rumus persentase yang sama dengan deadline effective commitment yang sah sebelum completion. | EXPECTED, histori COMMITMENT dan completion fisik. Periode completion. Original tetap diagnostik. | `null` pada runtime dengan sumber fisik yang kini tersedia. Perubahan janji dapat mengubah effective commitment tanpa mengubah original/requested. |
| `Quantity Mismatch Rate` | `(SHORT + OVER) ÷ FINAL comparable eligible × 100%`. | EXPECTED, active RECEIVING dan closing yang sah. Expected positif, receipt sah, UOM sebanding. Closing business date. | `null` bila denominator nol. OPEN, tidak ada receipt, quantity/UOM invalid dikeluarkan. |
| `S-FILL` | `Σ min(received_aktif_i, expected_i) ÷ Σ expected_i × 100%` dalam grup `supplier + material + UOM`. | Kuantitas episode FINAL eligible dan closing business date, grup identitas lengkap. Weighted by quantity di dalam grup. | Under dan over tidak saling menutup lewat surplus karena cap per inbound. Overdelivery ditangkap mismatch. Fill pada sebuah line over dapat tetap 100% untuk makna cakupan expected. |
| `S-LEAD` | `Σ hari kalender WIB (completion fisik − release date) ÷ jumlah FINAL eligible`. | Release dan completion fisik valid, completion tidak mendahului release. | `null` karena completion fisik belum tersedia. Missing/invalid release menjadi alasan eksklusi bila relevan. |
| `S-CHANGE` | Jumlah event `CHANGE` sah yang visible pada `as_of` dan berada pada periode event WIB. | COMMITMENT, canonical INITIAL dan CHANGE. Future atau post-closing tidak masuk. | Tanpa population/INITIAL yang sah menjadi unavailable. Dengan histori sah dan nihil CHANGE dapat bernilai 0 count. Bukan persentase. |

Sebagai contoh interpretasi UJI, dua FINAL eligible tepat waktu dari dua menghasilkan `2/2 = 100%` pada definisi final-only bila bukti delivery lengkap. Delapan OPEN overdue tetap terlihat lewat cohort backlog `REQUESTED_BUSINESS_DATE`. Angka final-only tidak mengukur delapan OPEN. Pada snapshot runtime, angka OTD tersebut tetap contoh definisi karena physical delivery belum tersedia. Pada fill, dua line expected 100 dan 50 dengan received 120 dan 30 menghasilkan `(100 + 30) / 150 = 86,67%` untuk grup yang sama. Percentage memakai presisi server dan pembulatan tampilan. Kuantitas sumber tetap exact decimal.

### 5.2 Inventory

| Kode | Rumus dan grain | Denominator / batas |
|---|---|---|
| `I-VAR` | Per material/cutoff `physical − system`. Per UOM `signed_net = Σ variance`, `absolute = Σ abs(variance)`, `positive = Σ positive variance`, `negative = Σ abs(negative variance)`. | Hanya comparable lines. Tidak ada angka total lintas KG dan PCS. Negative magnitude disajikan positif sebagai besaran. Jika nihil perbandingan valid, nilai grup terkait NULL. |
| `I-EXACT` | `MATCHED ÷ comparable material observations × 100%` pada run eligible. | Variance NULL dikeluarkan. Rollup menggunakan jumlah numerator/denominator antarkelompok cutoff eligible. Nol denominator menghasilkan NULL. |
| `I-COVER` | `pasangan valid dalam scope ÷ jumlah item STOCK dalam declared COUNT population × 100%`. | Declared planned population memisahkan known coverage dari observasi subset. UOM mismatch dapat sudah terobservasi tetapi masih tidak memenuhi numerator “pasangan valid” pada implementasi ini. Tanpa population, kelompok unavailable, dan kelompok known dapat dihitung sebagai aggregate tersendiri. |
| `I-REPEAT` | Hitung material unik yang punya discrepancy pada minimal dua cutoff distinct, dalam konteks longitudinal dengan UOM, skenario dan populasi sebanding. | Jika tidak ada material comparable pada dua cutoff, hasil NULL. Jika syarat longitudinal ada tetapi nihil berulang, hasil 0. Run alternatif di cutoff yang sama tidak menambah periode. |

Contoh dua bahan +5 KG dan −5 KG memberi signed net `0 KG`, absolute `10 KG`, positive magnitude `5 KG`, negative magnitude `5 KG`, dan `variance_count=2`. COUNT `0` terhadap STOCK `100` memberi `−100` ketika eligible. COUNT `NULL` memberi variance `NULL`. Bila pasangan +5 KG dan −5 PCS, masing-masing muncul dalam grup satuannya sendiri. `I-EXACT` pada dua discrepancy comparable bisa `0/2 = 0%`. Tanpa comparable, `0/0` memberi `null`.

Sumber [register KPI](apps/api/src/modules/metrics/metric-registry.ts), [supplier metrics](apps/api/src/features/supplier-metrics/metrics.ts), [supplier presentation data](apps/api/src/modules/metrics/supplier-evaluation.ts), [inventory projection](apps/api/src/modules/metrics/inventory-evaluation.ts), [inventory selection SQL](apps/api/src/modules/metrics/inventory-metric.repository.ts) dan [reconciliation engine](apps/api/src/modules/reconciliation/reconciliation-engine.ts).

## 6. Database, transaksi, idempotensi dan integritas

| Migrasi | Isi dan kaitan audit |
|---|---|
| 001 | Users, warehouse, assignment, cutoff, batches, staging, issue, idempotency. Context UJI/ACTUAL dan FK dasar. |
| 002 | Master material dan supplier berscope mode. |
| 003 | Upgrade kind impor lama ke lima jenis canonical dan penjagaan terhadap schema drift. |
| 004 | Persistensi sesi autentikasi. |
| 005–007 | Persistensi preview, source metadata dan kapasitas field versi validator. |
| 008–009 | Audit UJI dan referensi batch. |
| 010–011 | Idempotency staging dan reason code audit. |
| 012 | Domain tables inbound/commitment/receiving, STOCK/COUNT, source row, grain dan constraint. Unique inbound scope, unique event, partial unique INITIAL/closing. |
| 013 | Reconciliation runs/lines dan evidence. Satu line per material per run. |
| 014–015 | Guard schema audit dan actor/idempotency. |
| 016 | Work order material rows dan indeks reader scoped. |
| 017–018 | Commit order untuk run serta explicit grants yang diperlukan runtime bila object dibuat melalui migrator berbeda. |
| 019 | Tambahkan warehouse, mode dan request hash secara nullable untuk replay legacy. Constraint mengharuskan metadata scope lengkap atau semua NULL. Uniqueness lama actor/action/key dipertahankan. |
| 020 | Preview revisions dan warning acknowledgments, plus committed inventory content identity serta penanganan legacy grain. |
| 021 | Snapshot referensi inbound baru, release/rule context dan FK correction scoped. Unique successor per receipt yang dikoreksi. |
| 022 | Available quantity, planned count IDs, variance `NUMERIC(21,6)`, immutable run summary/pair fingerprint, revision/supersession guards dan domain uniqueness pasangan. |
| 023 | Evidence storage states, upload jobs, claim/tombstone, audit actor/rules dan junction multi-batch. |
| proposed/024 | Proposal perubahan namespace idempotency, berada di luar canonical runner 001–023. |

- `scripts/migration-runner.mjs` memakai advisory lock, ledger `siris_schema_migrations`, checksum, dan transaksi per migrasi. Fresh dan rerun resmi punya hasil terpisah dari raw SQL. Checksum drift dan transaction failure diuji. Perubahan migrasi historis yang sudah diterapkan harus melalui jalur forward yang disetujui.
- `withTransaction` menggunakan `REPEATABLE READ`/read-only untuk snapshot multi-query dan `READ COMMITTED` dengan lock domain untuk mutasi utama. Retry bounded maksimal tiga percobaan pada serialization failure/deadlock definitif. Unknown commit outcome diselesaikan dengan lookup/replay identity yang sama bila tersedia. Retry bukan alasan mengulang storage I/O di dalam transaksi domain.
- Import staging menjaga source bytes hash dan row lineage. Domain writer menerapkan business identity berlapis. Reconciliation menyimpan input pair, fingerprint, rules version dan summary serta immutable result lines. Evidence acceptance menyimpan metadata/task, memisahkan I/O dari DB, kemudian memverifikasi sebelum READY.
- Scope bukan hanya role. Batch impor dan tertentu pada rekonsiliasi juga dibatasi owner. PostgreSQL runtime privileges dan migrator dibedakan. Audit success transaksi domain dan result idempotency berada bersama bila seluruhnya DB-only. Evidence asynchronous memiliki tahap accepted dan finalized terpisah karena file I/O.
- `database/seeds/001–004` membentuk referensi dan fixture UJI. `004` menambah cutoff 12 Desember 2026 dan tidak mengimpor domain rows manual. `database/preflight` memeriksa import integrity, inbound lifecycle, inventory reconciliation, dan evidence/audit. Hasil pemeriksaan cluster disposable hanya menggambarkan fixture yang dipasang.

Sumber [migration runner](scripts/migration-runner.mjs), [001–023](database/migrations), [transaksi](apps/api/src/shared/db/transaction.ts), [idempotency](apps/api/src/shared/db/idempotency.ts), [preflight](database/preflight), [seeds](database/seeds), [panduan DB](database/README.md).

## 7. Keamanan, recovery, performa dan UX

| Area | Kontrol dan bukti saat ini | Batas verifikasi |
|---|---|---|
| Auth/session | Sesi server, akun aktif, gudang assignment, role pada server, cookie, CORS dan CSRF. Unit dengan origin fixture, PostgreSQL, dan browser mencakup variasi sesi/role. | SSO, deployment HTTPS, konfigurasi cookie milik origin target, dan kebijakan akun produksi belum diuji pada audit ini. |
| Access isolation | Filter warehouse/mode, relasi nested dan sebagian scope mengikat cursor. Read routes memakai scope aktual. Write menjalankan reauthorization dan owner guard bila disyaratkan. Browser menguji role denial, akses gudang silang, replay terbatas dan penanganan sesi berakhir untuk skenario terpilih. | Seluruh kombinasi deployment dan akses ACTUAL menunggu sumber serta matrix yang disahkan. |
| Evidence privat | PDF/JPEG/PNG, struktur, ukuran, checksum, private key, path/basename, file mode yang diatur storage, lease serta fencing. Worker tiap 5 s, maksimal 10 job per tick, lima upaya finalize sebelum terminal untuk kegagalan retryable. Jadwal cleanup normal setiap 15 menit, threshold umur 24 jam. | Retention, archive policy, malware scanning, server storage ACL, backup consistency dan alert target produksi masih terbuka. Keamanan isi evidence dan autentisitas fisik tidak berasal dari checksum. |
| Cleanup | DB claim harus berhasil sebelum delete. Live lease, pending job dan metadata aktif melindungi berkas. Hasil cleanup memberi state retryable bila storage/DB tidak pasti. Tes dua kasus × lima pengulangan lulus. | Riwayat flaky Phase 10 tetap tercatat sebagai kejadian historis. Lima pengulangan audit ini lulus. |
| Audit dan log | Outcome terpisah, audit metadata di-allowlist, korelasi accept/finalize, system/pengguna dibedakan. Unit `error-log-redaction.test.ts` memeriksa redaksi error runtime. DB-only mutations diuji rollback serta replay. | Audit append-only pada aplikasi. Retensi/legal policy, pengendalian operator/admin dan immutable external retention belum diverifikasi. |
| Backup dan restore | Runner restore menjalankan hanya kasus terpilih pada cluster dan DB restore terpisah. Fixture mencakup domain rows, reconciliation, evidence dan checksum, audit serta replay menurut test `backup-restore-fixture.ts` dan pemanggilnya. | UJI restore tidak memberikan target RPO/RTO atau kesiapan media produksi. |
| Responsivitas dan aksesibilitas | Komponen memiliki label form, status error/loading, tombol dengan teks, fokus dan pengujian contrast. Browser mencatat viewport WO 390 px, keyboard filter dan navigasi representatif. | Audit manual seluruh halaman/breakpoint, screen reader menyeluruh dan compliance WCAG belum dibuktikan. |
| Query dan beban | Domain loader inbound membaca DB dalam chunk 200 per gudang, tetapi mengevaluasi seluruh scope pada endpoint evaluasi sebelum memaginasi respons. Inventory membatasi periode hingga 100 cutoff, output list/line berlimit. File evidence limit 5 MiB, file impor dibatasi environment. | Untuk skala shared perlu profile SQL/EXPLAIN, load test dan target resmi. Angka loopback di bagian 9 merupakan observasi fixture saja. |
| Kredensial dan distribusi | Pemeriksaan tracked repository selesai tanpa temuan pada checker proyek. `credential.md`, `.env`, paket sumber demo lokal diabaikan Git. `.env.example` merupakan template tracked untuk konfigurasi. | Pemeriksaan ini tidak membuka file tersebut dan tidak memverifikasi seluruh Git history atau rotasi. Gate token Git tetap `BLOCKED` hingga ada bukti pemilik. Credential test CI bersifat fixture disposable. |

## 8. Temuan dan kesenjangan yang dapat ditelusuri

| ID · tingkat | Jenis dan bukti | Dampak dan penutupan |
|---|---|---|
| A-01 · Tinggi untuk gate QA | **Reproduced.** `tests/integration/database/migrations.test.ts:338–430` menjalankan semua seed setelah migration 018. `database/seeds/004_reconciliation_demo_uji.sql` menambah cutoff satu gudang/mode. Fixture kemudian membuat batch EXPECTED memakai seluruh baris `cutoff_contexts` dan memasukkan `source_ref='LEGACY-LINE'` untuk tiap batch pada scope yang sama. PostgreSQL menolak `uq_inbound_references_source` di baris fixture 363, pada penyiapan data setelah 019, sebelum assertion preservasi 020–023. Dua run opt-in sama-sama 81 lulus dan 1 gagal. | Full migration acceptance PARTIAL. Ini kegagalan data fixture yang diverifikasi. Fresh 001–023 dan rerun no-op punya bukti terpisah. Koreksi fixture perlu menetapkan cutoff yang dituju atau seed yang sesuai skenario, mempertahankan assertion hasil legacy dan constraint domain. Tidak perlu mengubah migration 019 atau menghapus ledger data. |
| A-02 · Sedang | **Reproduced.** `npm run test:unit -- --reporter=dot` pada lingkungan awal terkena pembatasan `listen EPERM` dalam sandbox. Di luar sandbox dengan env tanpa origin fixture eksplisit, 6 auth assertions menerima 403 saat fixture mengirim `http://localhost:5173`. Perintah eksplisit `ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --reporter=dot` lulus 682/682. | Reproducibility perintah unit tergantung origin fixture. Hasil 403 membuktikan origin guard bekerja, dan perintah deterministik harus tercatat saat verifikasi tim. |
| A-03 · Sedang | **Drift requirement/config.** DOC-04/DOC-05 menyatakan preview 30 menit. TTL runtime configurable, panduan/runner demo 3.600 s, CI 900 s. | Gate waktu 30 menit belum memiliki bukti pemenuhan lingkungan target. TTL yang ditetapkan pemilik proses perlu dikunci di profil dan dibuktikan dengan uji expiry. |
| A-04 · Sedang | **Drift komentar.** `apps/web/src/shared/access/access-matrix.ts` mempunyai komentar lama bahwa run/evidence belum disetujui. Kode `canPerformAction`, route Warehouse dan browser UJI membuktikan aksi tersedia sesuai role. | Maintenance risk jika komentar dibaca sebagai aturan. Referensi perilaku adalah action matrix aktual dan route. |
| A-05 · Sedang | **Batas format/operasional.** XLSX parsing saat ini menggunakan parsing ZIP/XML lokal, lokasi `sheet1.xml` tetap serta mengambil nilai tersimpan. Limit multipart melindungi ukuran upload, namun tidak ditemukan limit eksplisit jumlah/ukuran hasil dekompresi di adapter. | File kerja perlu mengikuti kontrak yang tercantum. Untuk lingkungan terbuka, lakukan review defensif resource handling parser, batas ekstraksi dan workload representatif. Tidak ada uji beban parser yang diklaim lulus. |
| A-06 · Sedang | **Risiko skala/query.** UC-04/05/08 membaca semua kandidat inbound scope sebelum result pagination. Ringkasan UC-04 mengembalikan daftar ID kategori scope, bukan hanya counts. Browser fixture 112 inbound memberi bukti performa lokal. | Response size, CPU dan waktu database pada gudang yang jauh lebih besar membutuhkan pengukuran. UI berlabel “pada halaman yang dimuat” untuk filter client, sehingga hasil pencarian lokal tidak menyatakan seluruh populasi sudah disaring. |
| A-07 · Sedang | **Keputusan bisnis/kompatibilitas.** Migration 019 mempertahankan uniqueness actor/action/key lintas gudang. Preview pair dapat membaca dua batch yang secara scope diizinkan, tetapi POST baru memerlukan kedua batch dimiliki actor. | Key yang sama lintas gudang bisa konflik menurut kontrak sekarang. Peran Warehouse sah belum otomatis dapat membuat run dari batch rekan gudang. Revisi butuh persetujuan owner/RBAC dan uji replay legacy. |
| A-08 · Rendah | **UX identifier dan lint.** Sufiks enam karakter merupakan label tampilan dan tidak menjamin unik. Filter yang meminta ID teknis tetap memakai nilai penuh bila diperlukan. Build lulus dan lint mengeluarkan 95 peringatan, nol error. | Label pendek berguna untuk scan. Pada dua label sama, konfirmasi dari sumber, revision, tanggal, atau metadata lengkap di detail. Peringatan lint perlu dibaca sebagai kondisi repository aktual. Klaim “0 warning” laporan terdahulu belum cocok snapshot ini. |
| A-09 · Blocker produksi | **Sumber/otorisasi.** ACTUAL tertutup. Tidak ada completion fisik untuk OTD-R, OTD-C, S-LEAD. I-COVER mensyaratkan planned population, dan pairing perlu bukti waktu/skenario/revisi sumber. | Membuka ACTUAL, metrik delivery, dan coverage luas memerlukan kontrak berwenang, data sumber serta approval. |
| A-10 · Blocker publikasi/produksi | **Keputusan manusia.** Credential gate dan kebijakan storage privat, retensi, malware scan, backup target dan deployment belum dibuktikan. Database shared dan PostgreSQL 16.6 belum diperiksa pada audit ini. | Pemilik kredensial/security/infra menyelesaikan gate dan menambah bukti tanpa menyalin nilai rahasia. |
| A-11 · Sedang | **Keluaran operasional worker.** `EVIDENCE_MAINTENANCE_UNAVAILABLE` generik untuk error tick. Informasi yang tersedia di log itu sendiri tidak memisahkan job query, storage, dan cleanup. Queue status dicatat pada siklus cleanup yang berhasil. | Saat error berulang, bedakan health/readiness, ketersediaan DB dan private storage dengan pemeriksaan operasional. Log tunggal bukan diagnosis root cause. |
| A-12 · Blokir klaim cakupan formal | **Sumber requirement.** SRS berisi slot 29 FR dan 14 NFR `SOURCE REQUIRED`. Struktur UC dan aturan BR dapat ditinjau. | Cakupan UC dapat dibuktikan. Nomor/teks resmi FR/NFR, target perf dan acceptance stakeholder memerlukan dokumen yang disahkan. |

Audit memperbarui kondisi inventory dan repository tanpa menutup historis issue register secara otomatis. [Open decisions](docs/backend/SIRIS_OPEN_DECISION_REGISTER.md), [CI](.github/workflows/repository-checks.yml), [snapshot baseline](docs/backend/SIRIS_FINAL_RELEASE_REPORT.md).

**A-13 · Tinggi untuk demo lokal yang sedang berjalan.** Probe read-only terpisah dari browser acceptance menemukan web `127.0.0.1:5181/` HTTP 200, proxy `/api/v1/health` HTTP 200, API `127.0.0.1:3001/health` HTTP 200 dan `127.0.0.1:3001/ready` HTTP 503 (`SERVICE_NOT_READY`). Listener Node pada kedua port teramati. `pg_isready` pada port default 5432 tidak menerima respons. Alamat database runtime yang sebenarnya belum dibuktikan, sehingga port 5432 hanya satu hasil observasi. Controller readiness juga dapat gagal bila `DATABASE_URL` belum tersedia, schema/grant `import_batches`, `audit_event_batches` atau `evidence_upload_jobs` belum siap, storage privat gagal dicek, atau server sedang draining. Bukti yang ada menunjukkan UI dan API process hidup serta instance 5181 belum siap untuk demo data pada saat probe. Tidak dilakukan login atau perubahan pada instance tersebut. Runtime browser disposable yang terpisah mencapai readiness dan lulus acceptance. [Readiness controller](apps/api/src/controllers/health.controller.ts), [panduan lokal](development-docs/LOCAL_UJI_GUIDE.md).

## 9. Bukti eksekusi aktual

| Perintah yang dijalankan | Exit | Hasil dan konteks |
|---|---:|---|
| `npm test --workspace=@siris/web` | 0 | 25 file, 279 lulus, 0 gagal, 0 skip. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --project api --reporter=dot` | 0 | 38 file, 403 lulus, 0 gagal, 0 skip. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --reporter=dot` | 0 | 63 file, 682 lulus, 0 gagal, 0 skip. Hasil gabungan kedua suite di atas. |
| `npm run test:unit -- --reporter=dot` dalam sandbox tanpa listener diizinkan | 1 | 651 lulus dan 31 gagal dengan hambatan localhost `EPERM`. |
| `npm run test:unit -- --reporter=dot` di luar sandbox dengan origin bawaan lingkungan | 1 | 676 lulus dan 6 gagal. HTTP 403 origin pada auth fixtures. Ulangan dengan origin eksplisit lulus. |
| `bash scripts/test-backend-release.sh regular` | 0 | PostgreSQL 18.6 disposable. 68 lulus dan 14 opt-in skip dari 82 kasus. |
| `bash scripts/test-backend-release.sh opt-in` | 1 | Dua eksekusi di luar sandbox dari cluster baru masing-masing 81 lulus, 1 gagal, 0 skip. A-01. Percobaan awal di sandbox berhenti sebelum test karena EPERM. Fresh official migration 001–023 dan rerun via ledger berjalan di kedua eksekusi. |
| `SIRIS_BROWSER_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' bash scripts/test-backend-release.sh frontend` | 0 | Chrome `159.0.8154.108` + PostgreSQL 18.6. Satu alur acceptance yang mencakup 16 UC. Lima jenis XLSX, STOCK CSV pembanding, evidence real HTTP 202 → READY, scope/auth, UI/API/DB. |
| `bash scripts/test-backend-release.sh frontend` tanpa `SIRIS_BROWSER_BIN` | 1 | Playwright headless shell bawaan tidak terpasang. Ulangan memilih Chrome yang terpasang dan lulus. |
| `SIRIS_CLEANUP_RUNS=5 bash scripts/test-backend-release.sh cleanup` | 0 | Dua kasus cleanup dalam lima pengulangan (10 eksekusi skenario dari dua kasus unik). |
| `bash scripts/test-backend-release.sh runtime` | 0 | Dua tes runtime nyata. Liveness/readiness, SIGTERM, port conflict/config invalid dan DB unavailable sesuai assertion. |
| `bash scripts/test-backend-release.sh restore` | 0 | 1 kasus restore lulus dan 13 kasus lain skip karena selector. Fresh dump dan restore ke DB kedua. 13 tabel dibandingkan, 89 PK/FK, 1 file evidence terverifikasi, asosiasi audit, API readback serta replay cocok. |
| `npm run lint` | 0 | 0 error dan 95 Vue warnings. |
| `npm run typecheck` | 0 | Kontrak, API, dan web. |
| `npm run build` | 0 | Kontrak, API, dan Vite production build web. |
| `npm run tokens:check` | 0 | 424 token tersinkron. |
| `python3 scripts/check_repository.py --tracked` | 0 | 513 tracked files, 0 temuan menurut checker. Keluaran tidak menyatakan ketiadaan rahasia pada seluruh histori. |
| `git diff --check` dan pemeriksaan dokumen baru | 0 | Diff tracked dan whitespace `AUDIT-AKTUAL.md` diperiksa terpisah karena dokumen belum tracked pada saat audit. |

Regular dan opt-in memuat kasus yang overlap. Browser 16 UC merupakan cakupan dari satu alur acceptance dengan assertion, terpisah dari unit counts. Suite restore dan cleanup juga mengambil kasus dari pengujian integrasi yang telah dipetakan. Angka tersebut menunjukkan pengulangan selektif.

### 9.1 Cross-check bisnis browser

| Test ID audit | UC dan assertion representatif | Status |
|---|---|---|
| AU-BR-01 | UC-01, 02, 03, 07, 16. EXPECTED/INITIAL/CHANGE/RECEIVING melalui browser XLSX, OPEN partial, correction dan snapshot `as_of`, closing dan penolakan post-FINAL. | PASSED UJI |
| AU-BR-02 | UC-04, 05, 07. Exception dan notifikasi menggunakan fakta yang sama, independensi time/quantity, dan related history. | PASSED UJI |
| AU-BR-03 | UC-08. Bukti population, backlog, dan blocked physical KPI melalui UI/API. | PASSED UJI untuk perilaku unavailable |
| AU-BR-04 | UC-09, 10, 12, 13. Saldo vs available, zero vs NULL, fallback, exact pair/fingerprint, save, immutable history dan source yang digantikan. | PASSED UJI |
| AU-BR-05 | UC-14. DB menyimpan `-5.000000` dan `5.000000` KG. UI menampilkan signed net terpisah dari absolute dan grup PCS, serta I-COVER unavailable jika population absen. | PASSED UJI |
| AU-BR-06 | UC-11. Backend nyata memberi 202. UI pending, DB `PENDING_FINALIZE`, finalizer test dilanjutkan, UI READY, download dan bytes diverifikasi sesuai assertion. | PASSED UJI |
| AU-BR-07 | UC-15. Audit/lineage, STOCK dan COUNT sebagai dua source, scope denial dan linked detail. | PASSED UJI |
| AU-BR-08 | UC-06. Production melihat WO demand, filter work order/material, pagination dan layout 390 px. | PASSED UJI |
| AU-BR-09 | UC-16 plus domain terkait. Negative import, duplicate, stale/revalidation, idempotent response, warehouse switch dan late response/sesi. | PASSED UJI untuk skenario suite |

Bukti intake XLSX berasal dari `tests/fixtures/synthetic-xlsx.mjs` dan browser nyata. Data perusahaan, dokumen fisik operasional dan template produksi yang belum disahkan tetap di luar lingkup. Koordinasi untuk HTTP 202 berada di [test hook](apps/web/tests/evidence-finalization.test-hook.mjs). Tidak ada perubahan kontrak endpoint untuk memicu 202. [Skrip browser](apps/web/tests/backend-v1.smoke.mjs).

### 9.2 Observasi performa, lingkungan dan versi

| Ukuran satu run lokal | Hasil |
|---|---|
| Ukuran dataset akhir | 15 batch, 112 inbound, 52 WO dan 1 run pada saat pengukuran. |
| Import staging / preview / commit | 16 pengukuran staging 3–16 ms. 15 preview 3–8 ms. 13 commit 3–47 ms. |
| Recon preview / save | 7 ms / 46 ms. |
| Evidence accept / pending hingga READY | 30 ms / 4.421 ms, termasuk koordinasi/polling test. |
| Notification filter / run lineage / WO filter | 3 ms / 14 ms / 3 ms. |
| RSS API yang dicatat | 132.400 KiB pada satu pengamatan skrip, sekitar 129 MiB. |

Angka di atas diambil dari marker `PHASE11_BROWSER_ENV` dan `PHASE11_BROWSER_OBSERVED_MS`. Tidak ada load concurrency production, distribusi p95/p99, atau SLA yang disetujui untuk pembandingan. CI mendeklarasikan PostgreSQL `16.6` dan Node 22. Audit lokal hanya memiliki PostgreSQL 18.6 dan Node 24.21.0. Compatibility 16.6 dan shared preflight `NOT VERIFIED`. [Workflow CI](.github/workflows/repository-checks.yml), [panduan DB](database/README.md).

## 10. Penerimaan, keputusan terbuka dan kesiapan

| Area | Status | Bukti/kondisi |
|---|---|---|
| Frontend technical verification UJI | PASSED untuk suite dan alur yang dijalankan | 279 tests, browser, build/typecheck. Lint lulus dengan warning. |
| Backend technical verification UJI | PARTIAL untuk gate rilis lengkap | 403 unit, 68 regular integration dan browser backend lulus. Satu opt-in migration test gagal reproducible saat penyiapan fixture. |
| Browser acceptance 16 UC | PASSED UJI | 16 UC lewat Chrome–API–PG disposable. Evidence async dan XLSX termasuk. |
| Demo instance `127.0.0.1:5181` saat probe | PARTIAL | Halaman dan health menerima request. Readiness dependency 503. Perlu memastikan DB/migrasi/privilege/storage yang dipakai proses aktif sebelum demo tersebut. |
| Demo capstone dari runner terisolasi | PASSED UJI untuk rehearsal teknis | Browser disposable melaksanakan alur lengkap. Paket demo/manual dan approval observer merupakan proses terpisah. |
| UAT readiness | PARTIAL | Skenario, data sintetis dan acceptance evidence tersedia. Gate migration dan readiness instance target perlu ditangani sebelum rehearsal pada instance yang akan dipakai. |
| Stakeholder acceptance | NOT VERIFIED | Belum ada observer sign-off yang ditunjukkan pada dokumen audit. |
| Evidence dan restore UJI | PASSED pada skenario yang diuji | Real 202, checksum/download, cleanup repeated, restore DB dan storage. |
| Shared/production DB dan target 16.6 | NOT VERIFIED | Bukti 18.6 disposable tidak mencakup data dan deployment target. |
| Credential gate/publication | BLOCKED | Konfirmasi pemilik untuk revocation/rotation masih diperlukan. |
| ACTUAL integration | BLOCKED | Sumber, physical completion, comparison basis dan role ACTUAL valid belum terverifikasi. |
| Production deployment | BLOCKED | Security gate, production storage/retention/backup policy, target DB, migrasi shared, dan acceptance belum terpenuhi. |

### 10.1 Traceability FR, NFR dan aturan V2

- `16/16` UC memiliki halaman atau shared workflow, route dan assertion browser aktual dalam dokumen ini. Penilaian tersebut menunjukkan coverage skenario UJI, bukan persetujuan desain proses mitra.
- `29 FR / 14 NFR` diketahui jumlahnya. DOC-04 memiliki 43 slot administratif `SOURCE REQUIRED`, tanpa identifier atau redaksi resmi yang dapat dipetakan menjadi spesifikasi final. DOC-05 menyediakan BR sebagai indeks aturan yang bisa diuji. Keyakinan source resmi per rule dan target NFR mengikuti status dokumen. [SRS](development-docs/04_SOFTWARE_REQUIREMENTS_SPECIFICATION.md), [traceability paket](development-docs/15_REQUIREMENTS_TRACEABILITY.md).
- **V2 B1/B2/B3.** Grain lewat source ref scoped dan histori correction/lifecycle terjaga dalam UJI. Requested, original, effective, closing dan completion fisik adalah data terpisah. Kontrak source identity ACTUAL dan privileged correction pasca-FINAL masih terbuka.
- **V2 B4/B5/B6.** `UNKNOWN`, zero, coverage dan operational distinct total terlihat. OTD/lead diblokir dan quantity metrics eksplisit cohort. Published historical manifest dan verifikasi resmi population/denominator menunggu kebutuhan dan sumber.
- **V2 B7/B8.** Cutoff memerlukan basis komparabilitas, revisi, dan lineage. I-VAR per UOM serta WO demand dibuktikan dalam UJI. Standar basis ACTUAL belum tersedia.
- **V2 B9/B10.** Evidence durable, audit event multi-batch, immutable preview, freshness dan role scope dicakup. Retention, malware scan, ownership policy, namespace idempotency 019, PostgreSQL 16.6, preflight shared, dan sumber ACTUAL masih di register keputusan.

### 10.2 Istilah untuk presentasi

| Istilah | Arti dalam SIRIS |
|---|---|
| Batch / stage | Satu pengajuan file yang tersimpan untuk diperiksa sebelum menulis data bisnis. |
| Preview / revision | Hasil penilaian file dengan versi data dan aturan tertentu. Validasi ulang membuat revisi baru. |
| Warning acknowledgment | Persetujuan pengguna atas peringatan pada revisi yang dipilih. Blocking error tetap harus diperbaiki. |
| Commit / COMMITTED | Simpan data bisnis secara atomik dan tahan lama. File yang berhasil diunggah belum tentu committed. |
| Idempotency / replay | Request yang diulang dengan key dan payload sama mengembalikan hasil operasi yang tersimpan jika sah. Tetap perlu scope dan reauthorization sesuai domain. |
| Source ref / lineage | Referensi identitas bisnis dari sumber dan jejak dari hasil sampai batch/baris yang menyediakannya. |
| UOM | Unit of measure seperti KG atau PCS. |
| `as_of` / cutoff | `as_of` membatasi evaluasi pada tanggal bisnis. Cutoff inventory mengikat titik/konteks observasi STOCK dan COUNT. |
| Pair fingerprint | Identitas versi pasangan hasil preview yang diteruskan saat menyimpan run. Menahan penggunaan preview lama untuk sumber yang berubah. |
| OPEN / FINAL | Status inbound dari keberadaan closing yang sah. Quantity dan time assessment mempunyai status sendiri. |
| Superseded | Versi/receipt lama yang punya pengganti melalui hubungan eksplisit. Histori tetap tersedia. |
| Net vs absolute variance | Net menunjukkan arah total selisih per UOM. Absolute menunjukkan besaran total selisih, sehingga positif/negatif tidak saling meniadakan. |
| `NULL` / missing / zero | NULL berarti unavailable. Missing row berarti observasi tidak ditemukan. Zero adalah nilai numerik yang benar-benar tercatat atau diperoleh sesuai aturan. |
| `NOT_COMPARABLE` / `UOM_MISMATCH` | Fakta tersedia tetapi basis atau unit yang diperlukan untuk membandingkan belum cocok. |
| `PENDING_FINALIZE` / `READY` | Upload diterima dan sedang difinalisasi, lalu baru READY setelah objek final lolos verifikasi. |
| `SOURCE_NOT_AVAILABLE` | Sumber mode atau domain belum tersedia. Tidak ditampilkan sebagai dataset UJI atau KPI 0. |
| RPO/RTO | Batas kehilangan data dan waktu pemulihan yang disepakati untuk deployment. Angka resmi belum dibuktikan. |

Dokumen operasional lanjutan yang sudah ada adalah [UAT checklist](docs/backend/SIRIS_UAT_CHECKLIST.md), [panduan demo capstone](docs/backend/SIRIS_CAPSTONE_DEMO_GUIDE.md), [defense arsitektur](docs/backend/SIRIS_ARCHITECTURE_DEFENSE.md), [panduan lokal UJI](development-docs/LOCAL_UJI_GUIDE.md), dan [register keputusan manusia](docs/backend/SIRIS_OPEN_DECISION_REGISTER.md).
