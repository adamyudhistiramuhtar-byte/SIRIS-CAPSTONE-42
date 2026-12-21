# SIRIS Backend Implementation State

## Phase 2 — Import integrity dan tata kelola data

**PASSED untuk jalur impor UJI yang diverifikasi.** Baseline lokal berada pada `feature/backend-logic-completion`, HEAD `c604941` dengan perubahan Phase 0/1 yang sudah ada di working tree. Status penerimaan Phase 0/1 dan daftar keputusan terbukanya tercatat di [IMPLEMENTATION_STATUS.md](../../development-docs/IMPLEMENTATION_STATUS.md#phase-0-dan-phase-1--baseline-dan-fondasi-backend). Pekerjaan Phase 2 mencakup UC-16 serta jalur impor yang dipakai UC-01, UC-02, UC-03, UC-09 dan UC-10.

`/areas/siris.md` dan dokumen dengan nama `SIRIS_IMPLEMENTATION_STATE.md` belum tersedia saat fase dimulai. Konteks diambil dari [AGENTS.md](../../AGENTS.md), [PRD](../../development-docs/03_PRODUCT_REQUIREMENTS_DOCUMENT.md), [business rules/RBAC](../../development-docs/05_BUSINESS_RULES_RBAC.md), [kontrak impor](../../development-docs/08_DATA_CONTRACT_IMPORT_SPECIFICATION.md), [kontrak API](../../development-docs/09_API_SPECIFICATION.md), [PM decision register](../../development-docs/PM_DECISION_REGISTER.md), [V1](../../development-docs/SIRIS_FINAL_BACKEND_SPEC.md), dan [V2](../../development-docs/SIRIS_BACKEND_BUSINESS_REVIEW_V2.md). Inventaris [DOC-15](../../development-docs/15_REQUIREMENTS_TRACEABILITY.md) masih menandai statement dan ID asli 29 FR serta 14 NFR sebagai SOURCE REQUIRED. Baseline tetap 16 UC, 29 FR, 14 NFR.

### Identitas dan aturan bisnis

| Jenis | Identitas yang ditegakkan | Jalur aplikasi dan constraint |
|---|---|---|
| EXPECTED · UC-01 | `warehouse_id + mode + source_ref` | Validator mendeteksi duplikat batch dan referensi committed, termasuk lookup yang masih kosong saat preview lalu terisi sebelum commit. Writer tetap memakai key yang sama di `inbound_references`. |
| COMMITMENT · UC-02 | Inbound dan `event_ref`, dengan maksimum satu INITIAL | Referensi harus committed di scope batch. Duplicate event, INITIAL ganda, atau CHANGE tanpa INITIAL yang sudah tersedia menurut urutan input memblokir preview. `commitment_events` tetap menegakkan kunci event dan INITIAL unik. |
| RECEIVING · UC-03 | Inbound dan `event_ref`, dengan maksimum satu closing | Validator mencocokkan UOM dengan inbound, memeriksa closing reference, dan menolak event duplikat atau receipt setelah closing. `receiving_events` tetap menjadi guard terakhir. |
| STOCK · UC-09 | Material tunggal per snapshot pada jalur aplikasi, dengan unique material/UOM yang sudah ada di DB | Duplicate dan mixed-UOM satu material membuat preview INVALID. Snapshot baru dengan isi saldo dan komponen support identik pada gudang/mode/cutoff yang sama terdeteksi walau request atau label sumber berubah. Metadata parser tetap tersimpan sebagai staging provenance. |
| COUNT · UC-10 | Material tunggal per sesi pada jalur aplikasi, dengan unique material/UOM yang sudah ada di DB | Duplicate dan mixed-UOM satu material ditolak sesuai grain engine. Counted zero dan null tetap berbeda. Lookup dataset committed memakai scope cutoff, identitas yang dinyatakan, dan fingerprint konten. |

Kunci request tetap `actor + action + Idempotency-Key` sesuai constraint 010. Gudang dan mode merupakan bagian dari hash dan verifikasi replay commit/recovery. Kunci aktif yang sama untuk actor dan action yang sama di gudang lain memberi 409. Commit dan recovery dapat memutar ulang hasil sukses setelah expiry reservation apabila scope dan request cocok. Reservation lama `IN_PROGRESS` yang kedaluwarsa ditinjau di bawah lock. Status batch tetap diperiksa sebelum menulis ulang. Rekaman sukses legacy tanpa request hash memakai pemeriksaan payload yang tersedia setelah reauthorization.

ID batch, hash file, UUID staging row dan posisi `component + row_number`, key bisnis domain, dan UUID revisi preview memiliki fungsi terpisah. Staging menyimpan raw representation dan normalized payload, dengan checksum file pada batch. Penulisan domain menyimpan FK ke staging row. Byte file asli tidak diarsipkan sebagai berkas terpisah oleh jalur ini. Respons preview melaporkan `source_coverage: UNKNOWN`. Committed menyatakan hasil impor tersimpan. Klaim kelengkapan sumber tetap memerlukan manifest yang disahkan. Reimport teridentifikasi sebagai INVALID dengan `duplicate_of_batch_id` opsional jika hasil identik dapat ditelusuri ke batch milik actor. Data committed dipertahankan ketika identitas yang sama dikirim dengan konten berbeda.

### Peta perubahan

| Modul | Perubahan |
|---|---|
| Parser dan validasi | [normalized-row-schemas.ts](../../apps/api/src/modules/import-validation/normalized-row-schemas.ts), [fixture-source-adapter.ts](../../apps/api/src/modules/imports/fixture-source-adapter.ts), dan [validation-service.ts](../../apps/api/src/modules/import-validation/validation-service.ts) menggunakan schema normalisasi yang sama untuk format, precision, null dan UOM. Canonical validator membedakan ERROR dari warning keterbatasan referensi UOM. Mapping saldo/support inventory yang perlu keputusan tetap berada di Phase 4. |
| Dependency dan provenance | [import-dependencies.ts](../../apps/api/src/modules/imports/import-dependencies.ts), [postgres-reference-snapshot.ts](../../apps/api/src/modules/imports/postgres-reference-snapshot.ts), dan [inventory-source-content.ts](../../apps/api/src/modules/imports/inventory-source-content.ts) memuat kode/ID master yang dipakai, inbound dan event relevan, cutoff, serta business key yang bisa berubah dari absent menjadi found. Resolved data dan himpunan lookup masuk ke fingerprint. Lock inbound 2-arg Phase 1 dipakai sebelum commit membaca ulang state. Lock inventory memakai scope gudang/mode/kind/cutoff. Referensi yang ditemukan dikunci selama mutasi. |
| Revisi dan warnings | [import-validation-context.ts](../../apps/api/src/modules/imports/import-validation-context.ts), [import-preview.service.ts](../../apps/api/src/modules/imports/import-preview.service.ts), dan [020](../../database/migrations/020_import_preview_revisions.sql) menyimpan revisi append-only per fingerprint, versi aturan, referensi, expiry, dan hasil. `validation_issues` tetap menjadi proyeksi revisi aktif. Warning punya ID khusus revisi, hash seluruh set, grup beserta count dan nomor baris, dan record acknowledgment dengan actor, timestamp serta ID. |
| Commit dan recovery | [domain-commit.ts](../../apps/api/src/modules/imports/domain-commit.ts), [domain-writers.ts](../../apps/api/src/modules/imports/domain-writers.ts), [imports.routes.ts](../../apps/api/src/modules/imports/imports.routes.ts), [import-staging.repository.ts](../../apps/api/src/modules/imports/import-staging.repository.ts), [recovery.ts](../../apps/api/src/modules/imports/recovery.ts), dan [idempotency.ts](../../apps/api/src/shared/db/idempotency.ts) memakai scope Phase 1 dan menyimpan state, lineage, acknowledgment, audit sukses, serta hasil idempoten dalam transaksi operasi. Recovery yang membuat revisi baru melewati lock yang sama dan bisa diulang dengan key yang sama. |
| Uji dan migrasi | [domain-commit.postgres.test.ts](../../tests/integration/domain-commit.postgres.test.ts), [import-preview.postgres.test.ts](../../tests/integration/import-preview.postgres.test.ts), dan [recovery-inbound.postgres.test.ts](../../tests/integration/recovery-inbound.postgres.test.ts) menguji aturan baru dan jalur Phase 1. [Preflight](../../database/preflight/import_integrity.sql) menginventarisasi pelanggaran grain, scope, lineage, dan row legacy tanpa menampilkan data sumber. Proposal yang sebelumnya bernomor 020 dipindah ke 021 tanpa perubahan isi SQL. |

### Kompatibilitas API dan migrasi

Path dan field request/response lama dipertahankan. Commit masih menerima `preview_fingerprint` dan daftar `acknowledged_warnings`, sekarang harus cocok dengan seluruh issue ID revisi yang aktif. `warning_set_hash` merupakan alternatif aditif. Preview juga menampilkan `preview_revision_id`, `warning_groups`, serta informasi provenance aditif. Preview lama yang masih pending perlu divalidasi ulang sebelum commit. Request dengan fingerprint revisi yang sudah diganti menerima `PREVIEW_CHANGED`. Perubahan dependency pada revisi aktif menerima `PREVIEW_STALE`. Pengiriman acknowledgement lama atau tidak lengkap menerima `WARNING_ACKNOWLEDGEMENT_OPEN`. Recovery yang pernah committed tetap dapat di-replay walau revisi aktif sudah berpindah.

Migrasi 020 menambah dua tabel append-only, fingerprint konten inventory untuk commit baru, index unik parsial, serta guard yang mencegah perubahan identitas batch/staging dan konten inventory committed. Migrasi 001–019 tidak diedit. Replay legacy inventory tanpa hash dicocokkan dengan staged source lengkap bila masih tersedia. Data historis tanpa staging lengkap atau format adapter yang bisa dibaca memerlukan inventaris sebelum klaim deduplikasi diperluas. Kunci lama `(snapshot_id,material_id,uom)` dan `(session_id,material_id,uom)` tetap melindungi rekaman yang sudah ada. Menambah unique material lintas UOM pada DB menunggu preflight data historis bersama dan keputusan inventory.

Preflight dijalankan pada database upgrade sintetis 019. Ia menemukan satu kelompok COUNT dengan multi-UOM yang sengaja disiapkan. Tujuh pemeriksaan lain bernilai nol. Migrasi 020 mempertahankan kedua baris COUNT, dan role runtime yang sudah berhak INSERT ke import batch memperoleh INSERT revision dan acknowledgment serta tetap tanpa DELETE revision. Pemeriksaan tidak memakai data historis bersama.

### Bukti eksekusi fase

| Command | Baseline yang dijalankan ulang | Setelah implementasi |
|---|---|---|
| `npm run lint` | Exit 0 | Exit 0 |
| `npm run typecheck` | Exit 0 | Exit 0 |
| `npm run build` | Exit 0 | Exit 0 |
| `git diff --check` | Exit 0 | Exit 0 |
| `npm run test:unit -- --project api` | Exit 0, 382 lulus | Exit 0, 382 lulus |
| `npm run db:migrate`, cluster UJI sementara | Exit 0, migrasi 001–019 | Exit 0, migrasi 001–020 |
| `npm run test:integration`, `SIRIS_RUN_PG_IMPORT_TESTS=true`, cluster sementara | Exit 0, 44 lulus, 12 skip | Exit 0, 49 lulus, 12 skip, 14 berkas |
| `psql -X -v ON_ERROR_STOP=1 -f database/preflight/import_integrity.sql` dan migrasi 020 pada fixture upgrade | — | Exit 0, dua baris legacy dipertahankan dan grant runtime diverifikasi |

Dua belas tes migrasi destruktif tetap opt-in dan dilewati. PostgreSQL 18 nyata digunakan untuk uji concurrent commit dari dua koneksi, lookup absent menjadi committed, duplicate lima jenis impor, replay setelah respons tidak diterima, rollback setelah domain insert dan sebelum commit, warning 110 baris, friksi key lintas gudang, scope ACTUAL negatif, dan replay setelah izin gudang dicabut. Recovery dua request paralel menghasilkan satu revisi baru, satu audit sukses, dan satu hasil durable meski berawal dari reservation legacy kedaluwarsa. Regresi lintas Phase 1 termasuk tes precision cursor, batas waktu Jakarta, desimal eksak, scope nested rekonsiliasi, dan idempotensi replay.

### Keputusan terbuka dan kesiapan Phase 3

Phase 2 memberi fondasi teknis untuk Phase 3. Confirm source grain line/schedule, identitas supplier/material resmi, otoritas koreksi sesudah FINAL, makna physical delivery versus administrative closing, dan versi sumber yang berwenang sebelum mengubah semantik inbound. Kontrak kalender bisnis yang sudah dijalankan tetap Asia/Jakarta. Definisi ACTUAL dan kelengkapan dataset masih menunggu otoritas sumber. Phase 4 tetap memiliki keputusan `QTY AKHIR`/`QTY TERSEDIA`, basis cutoff dan populasi, support slot, serta pasangan/versi resmi snapshot. Perubahan hanya tersimpan di working tree dan migrasi dijalankan pada database UJI sementara. Phase 3 belum dimulai.

## Phase 3 — Domain inbound dan penilaian kanonik

**PASSED untuk jalur inbound UJI yang diverifikasi.** Otorisasi bisnis untuk koreksi setelah FINAL dan penilaian waktu delivery fisik tetap **BLOCKED** sampai keputusan dan sumber resmi tersedia. Verifikasi memakai working tree `feature/backend-logic-completion` pada HEAD `c604941`, termasuk perubahan Phase 0–2 yang sudah ada. `/areas/siris.md` tetap tidak ditemukan. Scope pemeriksaan meliputi AGENTS.md, PRD lokal, RBAC, kontrak impor dan API, keputusan PM, V1, V2, state Phase 2, dan migrasi kanonik 001–020. ID dan statement asli 29 FR serta 14 NFR tetap SOURCE REQUIRED.

### Temuan awal dan keputusan UJI

Identitas aktual `inbound_references` sudah unik pada `(warehouse_id, mode, source_ref)`. Kunci itu dipertahankan sebagai token line/schedule yang diberikan sumber UJI. Pengujian menyimpan dua line berbeda pada PO yang sama dan dua schedule untuk material yang sama. Keduanya menghasilkan identitas yang terpisah. Jika sumber hanya punya nomor PO atau `source_ref` yang berulang, impor tetap menolak konflik. Verifikasi bahwa field sumber ACTUAL mewakili satu line/schedule masih membutuhkan sampel dan definisi yang berwenang.

Commitment sudah menyimpan INITIAL dan CHANGE tetapi writer serta preview belum memblokir perubahan sesudah FINAL. Receipt sesudah closing sudah ditolak melalui jalur normal namun waktu closing belum dibandingkan dengan event inbound yang sudah ada. Existing receipt tidak memiliki hubungan koreksi. Loader exception sudah menerapkan `as_of`, tetapi evaluator lama menjumlahkan semua receipt dan belum memisahkan UOM, original promise, serta proksi waktu. Histori SQL sebelumnya menyembunyikan `event_ref` receipt dan memakai label master saat query. KPI supplier lama membaca seluruh receipt, sehingga perlu adaptasi saat replacement mulai disimpan.

Keputusan UJI fase ini memakai closing eksplisit dengan referensi nonkosong, satu closing per inbound dan kronologi yang sah. Otoritas bukti closing luar sistem masih OD-06. Receipt closing yang membawa quantity berkontribusi satu kali. Closing berdiri sendiri memakai quantity nol sesuai representasi legacy. Setelah closing, perubahan commitment biasa, receipt biasa, dan correction biasa gagal walaupun timestamp dimundurkan. Hasil penilaian tetap menampilkan OPEN atau FINAL secara independen dari status quantity dan waktu.

Koreksi UJI sebelum closing memakai `supersedes_event_ref` dan `correction_event_at` yang eksplisit. Target harus aktif, satu inbound/gudang/mode, bukan closing, dan koreksi terjadi setelah waktu event target. `received_at` dan UOM fisik target dipertahankan. Quantity pengganti penuh menjadi satu-satunya quantity aktif pada chain tersebut. Original event serta koreksi sebelumnya tetap tersedia. Unique target membatasi satu pengganti, dan urutan ketat serta histori append-only mencegah cycle. Koreksi sesudah FINAL, retur, dan pembukaan ulang tetap memerlukan keputusan terpisah.

`received_at` membawa waktu observasi receipt. Event koreksi dinilai menurut `correction_event_at`. `recorded_at` berasal dari `created_at` database. Closing memberi `closing_at` dan status perbandingan terhadap effective commitment dalam basis `CLOSING_PROXY`. `physical_delivery_at` tetap null dan `physical_delivery_status` bernilai UNKNOWN. `release_date` hanya ada jika disediakan sumber. Tanggal kebutuhan disimpan dan dijaga tetap terpisah dari histori janji. Kode material dan supplier serta nama supplier untuk record baru disimpan pada saat impor. Legacy memakai kode asli dari staging jika tersedia. Nama historis legacy yang tidak direkam tetap kosong.

### Peta implementasi

| Modul | Perubahan |
|---|---|
| UC-01/02/03 dan validasi UC-16 | [normalized-row-schemas.ts](../../apps/api/src/modules/import-validation/normalized-row-schemas.ts), [validation-service.ts](../../apps/api/src/modules/import-validation/validation-service.ts), [import-dependencies.ts](../../apps/api/src/modules/imports/import-dependencies.ts), [postgres-reference-snapshot.ts](../../apps/api/src/modules/imports/postgres-reference-snapshot.ts), dan [domain-writers.ts](../../apps/api/src/modules/imports/domain-writers.ts) menangani release date opsional, reference snapshot, event koreksi, target aktif, dan validasi penutupan. Commit Phase 2 memeriksa ulang preview setelah lock agregat. Versi aturan impor naik ke `siris-uji-import/3`. |
| UC-04 | [inbound-time.ts](../../apps/api/src/modules/inbound/inbound-time.ts), [inbound-correction.ts](../../apps/api/src/modules/inbound/inbound-correction.ts), [inbound-assessment.ts](../../apps/api/src/modules/inbound/inbound-assessment.ts), dan [inbound-observations.repository.ts](../../apps/api/src/modules/inbound/inbound-observations.repository.ts) memisahkan waktu event, scope, active receipt, lifecycle, quantity, time, dan data quality. [Proyeksi exception](../../apps/api/src/modules/exception/inbound-exception.routes.ts) mempertahankan field lama dan menambah canonical facts serta distinct operational count. |
| UC-07 | [inbound-history.repository.ts](../../apps/api/src/modules/inbound/inbound-history.repository.ts) dan [inbound.routes.ts](../../apps/api/src/modules/inbound/inbound.routes.ts) memproyeksikan event ref, source row/batch yang berada dalam scope, waktu exact, recorded time, physical occurrence, closing reference, link supersedes, dan status receipt pada `as_of`. Cursor v2 mengikat gudang, filter tanggal, dan tanggal evaluasi. Pagination memakai tie-breaker unik saat timestamp sama. |
| Input UC-05/08 | [Notifikasi](../../apps/api/src/modules/notification/inbound-notification.routes.ts) memakai effective promise dari evaluator yang sama dan melabeli proksi closing. [Adapter KPI supplier](../../apps/api/src/modules/metrics/domain-metrics-source.ts) menerima facts UJI yang sama, termasuk hanya receipt aktif, agar koreksi tidak dihitung dua kali. Formula, populasi, dan denominator tetap dikerjakan di Phase 5. |
| Database | [Migrasi aditif 021](../../database/migrations/021_uji_inbound_lifecycle.sql) menambah reference snapshot, release date, scoped FK koreksi, unique target, CHECK shape, dan guard lifecycle yang memakai lock yang sama dengan importer. Histori UJI append-only dijaga pada ketiga tabel inbound. Proposal inert saat Phase 3 memakai nomor 022 dan tersedia sebagai [024](../../database/migrations/proposed/024_reconcile_idempotency_scope.sql) sejak Phase 6. |

Evaluator murni menerima ID inbound, tanggal acuan bisnis, reference identity, expected quantity/UOM, tanggal kebutuhan dan release opsional, histori komitmen, serta receipt dengan link replacement. Ia mengeluarkan lifecycle, original/effective promise dan histori, receipt aktif, jumlah observasi per UOM, remaining yang eligible, progress, status quantity dan waktu, dan masalah kualitas data. Batas evaluasi adalah awal hari berikutnya di Asia/Jakarta. CLOSE dan CHANGE di luar batas dikeluarkan. Hasil historis live memakai data yang sudah tersedia saat query. Late-arriving event dapat mengubah jawaban historis; published snapshot reproducible belum tersedia. Coverage dataset masih UNKNOWN. `0.000000` tanpa receipt berarti observasi nol.

`summary.total` tetap jumlah inbound yang dinilai. `operational_exception_count` baru adalah union distinct dari open overdue, late final, dan final quantity exception. Time dan quantity dihitung terpisah. Quantity incompatible atau UOM hilang tidak menghasilkan MATCH atau selisih numerik. Time exception tetap bisa muncul bila closing dan komitmen memenuhi syarat.

### Kompatibilitas dan preflight

Nama endpoint dan field inti lama dipertahankan. Field `delivery delay` lama tetap tersedia untuk client existing, dengan label `assessment.time.basis=CLOSING_PROXY`. Client yang belum membaca metadata baru masih dapat menampilkan istilah lama. UC-07 mengisi `event_ref` receipt dan menyediakan timestamp exact secara aditif. Receipt correction tetap bertipe wire `RECEIVING`, dengan `receipt_event_kind=CORRECTION`. Pagination yang masih memakai cursor v1 perlu dimulai ulang. Pending preview dari aturan impor Phase 2 perlu divalidasi ulang; replay hasil commit yang sudah durable tetap memakai mekanisme Phase 2. Kontrak frontend dan mode ACTUAL tidak diperluas.

[Preflight inbound](../../database/preflight/inbound_lifecycle.sql) berjalan baca-saja. Simulasi upgrade dari 020 memakai histori legacy sintetis yang memuat satu closing dengan referensi kosong dan satu komitmen sesudah closing. Hasil sebelum dan sesudah 021 sama. Dua expected, dua receipt, dan satu komitmen lama tetap tersimpan. Suite database UJI terisolasi juga menemukan satu fixture legacy yang kehilangan kode sumber pada staging. Seluruh pemeriksaan lain pada database suite bernilai nol. Remediasi untuk arsip bersama memerlukan inventaris dan bukti sumber. Jangan menebak referensi closing, mengubah timestamp, atau merekonstruksi label master yang tidak direkam.

### Bukti eksekusi

| Command | Baseline ulang | Setelah Phase 3 |
|---|---|---|
| `npm run lint` | Exit 0 | Exit 0 |
| `npm run typecheck` | Exit 0 | Exit 0 |
| `npm run build` | Exit 0 | Exit 0 |
| `git diff --check` | Exit 0 | Exit 0 |
| `npm run test:unit -- --project api` | Exit 0, 382 lulus | Exit 0, 390 lulus |
| `npm run db:migrate` pada cluster UJI sementara | Exit 0, 001–020 | Exit 0, 001–021 |
| `npm run test:integration`, `SIRIS_RUN_PG_IMPORT_TESTS=true` | Exit 0, 49 lulus dan 12 skip | Exit 0, 51 lulus dan 12 skip |
| `psql -X -v ON_ERROR_STOP=1 -f database/preflight/inbound_lifecycle.sql` di suite dan simulasi upgrade | — | Exit 0. Marker anomali legacy sintetis dan jumlah baris dipertahankan. |

Tes destruktif opt-in tetap dilewati. Integrasi PostgreSQL menguji correction chain, duplicate/fork, invalid target dan scope, DB guard append-only, closing terlalu awal, mutation backdate setelah closing, pagination pada mikrodetik/timestamp sama, referensi stabil setelah rename master, dan dua koneksi yang berkonkurensi pada closing melawan receipt serta commitment. Regresi Phase 1–2 termasuk stale preview, exact decimal, lock yang sama, replay legacy, reserve expiry, 110 warning, dan rollback setelah domain write tetap lulus.

### Keputusan terbuka dan dependensi

- **Identitas sumber ACTUAL BLOCKED.** Dibutuhkan field line/schedule atau sumber stabil yang disahkan. SIRIS UJI memakai `source_ref` sebagaimana diberikan kontrak sintetis.
- **Koreksi setelah FINAL BLOCKED.** Jalur biasa mempertahankan fakta final. Mekanisme amendment berprivilege, bukti, dan matriks persetujuan memerlukan keputusan stakeholder.
- **Penilaian delivery fisik BLOCKED.** Validasi arti closing dan sumber waktu fisik masih OD-06. Proksi UJI digunakan untuk perbandingan waktu terlabel, dengan timestamp delivery tidak tersedia.
- **Phase 4.** Fondasi impor UJI dan regresi inventory tersedia untuk digunakan. Mapping saldo, basis cutoff, populasi, dan pemilihan pasangan/run resmi tetap memerlukan pekerjaan domain Phase 4. Implementasi Phase 4 belum dimulai.
- **Phase 5.** Gunakan lifecycle, active receipts, effective/original promise, status quantity/time terpisah, dan data quality dari canonical assessment. Kelayakan denominator, cakupan sumber, backlog, serta pelabelan KPI pada client belum disahkan.

## Phase 4 — Inventory dan rekonsiliasi

**PASSED untuk jalur backend UJI yang diverifikasi.** Integrasi aksi simpan UC-12 dari frontend lama tetap PARTIAL selama client belum mengirim fingerprint. ACTUAL dan pemeriksaan basis waktu, populasi, serta revisi dari sumber mitra tetap **BLOCKED**. Batas ini berlaku untuk snapshot, count, rekonsiliasi, dan metrik. Phase 5 belum dimulai.

### Baseline, kontrak dan aturan domain

Branch `feature/backend-logic-completion` diperiksa dengan working tree Phase 0–3 yang sudah ada. Konteks dibaca dari AGENTS.md, PRD lokal, data contract, RBAC, keputusan PMD-17, review V1/V2, state Phase 2–3, serta DDL 001–021. `/areas/siris.md` tidak ditemukan. Daftar FR/NFR lengkap dan sampel sumber ACTUAL tetap SOURCE REQUIRED.

| Area | Temuan dan implementasi |
|---|---|
| UC-09 STOCK | Header tabular `QTY TERSEDIA` sebelumnya dipetakan ke `system_quantity`, sama seperti `QTY AKHIR`. Adapter STOCK memetakan `QTY AKHIR → system_quantity` wajib dan `QTY TERSEDIA → available_quantity` opsional. Nama field kanonik diterima pada sumber UJI yang sudah dinormalisasi. Saldo negatif yang valid disimpan persis. Header, sel, serta label tambahan tetap di staging. Dukungan historis tetap tersimpan dan dapat ditelusuri. Kontrak paket support terpisah masih SOURCE REQUIRED sehingga paket baru belum menulis support bisnis. Tidak ada perhitungan movement atau adjustment ERP. |
| UC-10 COUNT | Explicit counted `0` tetap nol, uncounted tetap `NULL`, dan yang tidak ada baris dicatat sebagai missing. Duplikat per material, termasuk UOM berbeda, ditolak pada preview, writer, dan insert baru UJI di DB. COUNT negatif ditolak dalam kontrak normalized. Populasi eksplisit berasal dari `planned_material_codes` jika tersedia dan dipetakan ke ID master saat commit. Tanpa daftar itu coverage populasi tetap UNKNOWN. Material STOCK di luar populasi yang dideklarasikan dilabeli `OUTSIDE_COUNT_POPULATION`. |
| Basis perbandingan | Kedua input harus COMMITTED, benar jenisnya, satu warehouse/mode UJI dan cutoff SIMULATED yang sama, serta mempunyai lineage material/baris sumber dalam scope. Metadata opsional `inventory_basis` membawa tipe `UJI_ALIGNED_ON_HAND`, `scenario_ref`, `population_ref`, `effective_at` dalam UTC hingga mikrodetik, dan `revision`. COUNT wajib menautkan `stock_revision`. Deklarasi UJI berarti kedua input sudah disejajarkan pada simulasi saldo on-hand per material. Tanggal efektif harus berada pada tanggal bisnis cutoff di Asia/Jakarta. Waktu efektif dari kedua deklarasi harus sama. Cutoff tanggal sama tanpa deklarasi bersama tetap ineligible. |
| Pemilihan pasangan | Resolver bersama dipakai preview, POST dan adapter UC-14. Ia memakai revisi STOCK yang dirujuk COUNT. Jika beberapa pasangan aktif memenuhi syarat pada tanggal terbaru yang eligible, hasilnya `AMBIGUOUS_PAIR`. Cutoff lebih baru yang belum memiliki pasangan dapat menghasilkan fallback terlabel ke tanggal yang lebih lama. Cutoff eksplisit tidak fallback. Jika salah satu scope tidak diizinkan, objek tidak ditampilkan. POST tetap memerlukan pemilik kedua batch sesuai implementasi lama dan memeriksa role serta assignment transaksi lagi. Otorisasi lintas pemilik satu gudang tetap keputusan stakeholder. |
| Revisi dan histori | `supersedes_revision` opsional menunjuk target COMMITTED dalam kind, cutoff, skenario, populasi dan scope yang sama. Fork ditolak. Default dan adapter UC-14 melewati sumber yang sudah diganti. Pasangan eksplisit yang masih memiliki basis historis yang sah tetap mengacu pada revisi asli dan run lama dapat dilihat dengan `SUPERSEDED_SOURCE`. Jika belum ada hubungan replacement, versi berbeda yang sama-sama eligible tetap ambigu. |

### Kontrak evaluator, penyimpanan dan kompatibilitas

Evaluator murni menerima pasangan eligible, satu material per sumber, kuantitas dan UOM exact, populasi opsional, versi `uji-engine/4`, dan toleransi UJI tetap `0.000000`. Union material mempertahankan baris dari kedua sumber dan material yang dideklarasikan. Status wire `MATCHED`, `DISCREPANCY`, `NOT_COUNTED`, `COUNT_MISSING`, `STOCK_MISSING`, `UOM_MISMATCH` dipertahankan. Status `OUTSIDE_COUNT_POPULATION` dan field reason ditambah. `BOTH_OBSERVATIONS_MISSING` menandai material terencana tanpa bukti dari kedua sisi. Variance numeric hanya muncul pada pasangan material valid, dihitung sebagai fisik dikurangi saldo. Input tetap NUMERIC(20,6). Selisih menggunakan NUMERIC(21,6) untuk mencakup batas kedua input. Summary exact per UOM memisahkan signed net, absolute, positif, magnitudo negatif, jumlah material dibandingkan/berselisih, dan jumlah observasi tanpa variance. Unit berbeda tidak dijumlahkan. Grup tanpa perbandingan numeric bernilai null.

Preview mengembalikan dua ID batch dan dua ID pihak domain, cutoff, metadata revisi, rules version dan fingerprint. POST memakai dua ID domain dan `pair_fingerprint` dari preview, serta `Idempotency-Key`. Fingerprint terikat pada scope, cutoff, basis, revisi, sumber dan rule version. Perubahan dependensi relevan menimbulkan `PAIR_STALE`. Satu run baru per pasangan/rule version dijaga unique index dan lock agregat. Header, lines, lineage, success audit, dan durable idempotency disimpan atomik. Replay dengan key lama yang sah dipertahankan. Percobaan dengan key baru untuk business identity sama memakai run yang sudah tersimpan. Run lama dan kuantitas historis dijaga append-only.

Endpoint dan nama field utama dipertahankan. Preview tanpa pasangan memberi `ok:false` dan kode domain pada GET. POST baru tanpa fingerprint mengembalikan `PAIR_PREVIEW_REQUIRED`. Frontend saat ini belum mengirim fingerprint. Action simpan dari UI tersebut menunggu penyesuaian kontrak client yang berada di luar izin Phase 4. Pending preview impor dari aturan sebelumnya perlu divalidasi ulang. STOCK tabular yang masih staged dengan adapter lama perlu diunggah ulang karena alias saldo lama tidak menyimpan identitas header asli. Cursor list UC-09 dan UC-13 perlu dimulai ulang. Field histori `total_variance` hanya tersedia jika terdapat satu UOM numeric pada run canonical. Legacy tetap terbaca dengan basis `LEGACY_UNVERIFIED` dan order yang belum tercatat dilabeli `AMBIGUOUS_ORDER`. Urutan tampilan legacy memakai timestamp exact dan UUID untuk pagination. Cutoff label hanya diambil dari relasi scope yang cocok atau dari konteks terverifikasi yang disimpan saat run dibuat.

### Modul dan file

| Modul | Pemetaan |
|---|---|
| UC-09/10 dan UC-16 | [Kontrak basis](../../apps/api/src/modules/inventory/inventory-basis.ts), [parser tabular](../../apps/api/src/modules/imports/tabular-source-adapter.ts), [writer](../../apps/api/src/modules/imports/domain-writers.ts), [dependency snapshot](../../apps/api/src/modules/imports/postgres-reference-snapshot.ts), [validator](../../apps/api/src/modules/import-validation/validation-service.ts), [hash konten](../../apps/api/src/modules/imports/inventory-source-content.ts), [inventory routes](../../apps/api/src/modules/inventory/inventory.routes.ts). |
| UC-12 | [Pair resolver](../../apps/api/src/modules/reconciliation/reconciliation-pair.repository.ts), [engine](../../apps/api/src/modules/reconciliation/reconciliation-engine.ts), [transaction service](../../apps/api/src/modules/reconciliation/reconciliation.service.ts), [routes](../../apps/api/src/modules/reconciliation/reconciliation.routes.ts). |
| UC-13 | [History repository](../../apps/api/src/modules/reconciliation/reconciliation-history.repository.ts) dan routes rekonsiliasi. |
| Input UC-14 | [Adapter](../../apps/api/src/modules/metrics/domain-metrics-source.ts) memilih satu persisted run yang fingerprint-nya cocok dengan pasangan UJI aktif yang unik. Run alternatif, legacy, dan ambigu tidak otomatis menjadi input KPI. Formula existing tetap kandidat. Phase 5 memiliki kontrak canonical berupa scope, cutoff, pair/revisi, rules version, fingerprint, summary per UOM, status/reason, nilai exact, dan lineage. |
| PostgreSQL | [Migrasi aditif 022](../../database/migrations/022_uji_inventory_reconciliation.sql) dan [preflight baca-saja](../../database/preflight/inventory_reconciliation.sql). Proposal inert nomor 022 dipindah ke 023 pada Phase 4 dan tersedia sebagai [024](../../database/migrations/proposed/024_reconcile_idempotency_scope.sql) sejak Phase 6, dengan isi SQL yang sama. |

### Migrasi, preflight dan keputusan tersisa

Simulasi upgrade 021→022 di PostgreSQL terpisah memuat satu material COUNT multi-UOM (95 KG dan 12 PCS) serta satu grup duplikat legacy dengan dua run tanpa urutan commit. Kedua baris COUNT, dua run, dan historical variance tetap tersimpan dengan nilai asli. Dua sumber legacy tanpa metadata basis tetap tercatat. Tidak ada deduplikasi atau backfill sintetis. Identifikasi baris legacy dan penetapan remediasi produksi membutuhkan arsip sumber, keputusan grain, dan otorisasi database shared.

Pada database suite dengan fixture sintetis, preflight menemukan lima sumber UJI tanpa deklarasi basis serta satu cutoff yang sengaja dipindahkan scope untuk menguji proteksi metadata historis. Counter lain nol. Hasil tersebut berlaku pada database pengujian.

### Bukti eksekusi

| Perintah | Baseline baru | Setelah Phase 4 |
|---|---|---|
| `npm run lint` | Exit 0 | Exit 0 |
| `npm run typecheck` | Exit 0 | Exit 0 |
| `npm run build` | Exit 0 | Exit 0 |
| `git diff --check` | Exit 0 | Exit 0 |
| `npm run test:unit -- --project api` | Exit 0, 390 lulus | Exit 0, 393 lulus |
| `npm run db:migrate` pada PostgreSQL UJI disposable | Exit 0, 001–021 | Exit 0, 001–022 |
| `npm run test:integration` dengan `SIRIS_RUN_PG_IMPORT_TESTS=true` | Exit 0, 51 lulus dan 12 skip | Exit 0, 57 lulus dan 12 skip |
| `psql -X -v ON_ERROR_STOP=1 -f database/preflight/inventory_reconciliation.sql` | — | Exit 0 pada suite dan simulasi upgrade |
| `psql -X -v ON_ERROR_STOP=1 -1 -f database/migrations/022_uji_inventory_reconciliation.sql` | — | Exit 0 pada upgrade dari 021. Perbandingan preflight dan nilai baris sebelum dengan sesudah upgrade identik. |

Regresi Phase 1–3 lulus pada suite API dan PostgreSQL, termasuk scope, transaksi/idempotensi impor, stale preview, pengakuan warning berkelompok, koreksi inbound, dan concurrent closing. Pengujian Phase 4 mencakup QTY AKHIR 100 dan QTY TERSEDIA 75, saldo negatif, counted zero dan NULL, incompatible basis dan ambiguous pair, fallback eksplisit, populasi terencana, presisi variance, agregasi per UOM, concurrent POST dengan key yang sama serta berbeda, rollback setelah header tersimpan, scoped cutoff label, supersession dan fork, serta pagination. Sebanyak 12 destructive migration test tetap dilewati.

### Dependensi Phase 5

Keputusan terbuka meliputi bukti ACTUAL common basis (freeze atau snapshot yang diselaraskan secara resmi), scope lokasi/lot, semantik dukungan dan mapping header mitra, kewenangan revisi/cross-owner, toleransi, populasi resmi dan denominator KPI, periode recurrence, serta publikasi hasil. Fondasi Inbound Phase 3 dan contract inventory UJI tersedia untuk fase berikutnya sesuai hasil pengujian. Phase 5 tetap terpisah.

## Phase 5 — Evaluasi, notifikasi, dan KPI

**PARTIAL secara keseluruhan.** Jalur UJI yang terverifikasi meliputi UC-04, UC-05, UC-06, metrik supplier berbasis jumlah dan histori komitmen, serta metrik inventory yang punya pasangan kanonik dan populasi sesuai definisi. OTD-R, OTD-C, dan S-LEAD dari database tetap **BLOCKED** pada bukti completion fisik. I-COVER hanya tersedia pada cutoff dengan populasi terencana yang dideklarasikan. ACTUAL tetap nonaktif.

Baseline `feature/backend-logic-completion` diperiksa sebelum perubahan. Konteks berasal dari AGENTS.md, PRD dan aturan lokal, PMD-14, PMD-17, V1/V2, state Phase 0–4, dan migrasi 001–022. `/areas/siris.md` tidak ditemukan. SRC-09 §6.6 yang disalin ke PRD memberikan rumus kandidat untuk sepuluh metrik. SRS/analisis fitur final dan persetujuan stakeholder ACTUAL masih SOURCE REQUIRED.

### Temuan aktual dan aturan evaluasi

- **UC-04 dan UC-05.** Notifikasi lama sudah memproyeksikan exception, tetapi ID berubah bersama `as_of`. Kedua endpoint kini mengambil satu proyeksi assessment scoped yang sama. Dimensi lifecycle, waktu, kuantitas, dan kualitas data tetap terpisah. Final terlambat dengan UOM berbeda tetap memiliki time exception. Ringkasan lama dipertahankan dan hitungan distinct domain tetap tersedia. `time_exception_count` tetap hitungan keterlambatan FINAL. OPEN overdue tersedia sebagai kategori terpisah. Notifikasi aktif pada tanggal evaluasi, mencerminkan kategori exception, dan memiliki ID stabil per mode, gudang, inbound, dan kategori. OPEN overdue berhenti muncul ketika record FINAL pada `as_of`. Tidak ada penyimpanan status baca atau pengiriman baru.
- **UC-08.** Adapter terdahulu mengisi arrival dan completion dari closing dan mengulangi kalkulasi kuantitas serta histori. Adapter baru memakai receipt aktif, janji awal/efektif dan histori eligible dari fakta kanonik. Proksi closing hanya dipakai oleh exception dan notifikasi UJI. Supplier KPI fisik memakai `UNAVAILABLE` sampai ada bukti. Cohort kuantitas memakai tanggal closing UJI, backlog memakai requested date dan S-CHANGE memakai tanggal event WIB. Cohort completion fisik memiliki hitungan ketersediaan sendiri. Angka 2/2 dengan 8 OPEN overdue diuji menggunakan fixture completion sintetis untuk memverifikasi pemisahan OTD dan backlog.
- **UC-14.** Pemilihan runtime memakai resolver dan fingerprint Phase 4. Ambiguous pair, run superseded, pair tanpa run, dan rule version tak cocok dicatat sebagai eksklusi. Riwayat tetap tersedia. I-VAR membaca nilai dan summary Phase 4. I-EXACT dan I-COVER memakai denominator masing-masing. I-REPEAT memakai cutoff distinct dengan material dan UOM yang sama serta tipe, skenario, dan referensi populasi yang kompatibel. Pada data tanpa kecocokan longitudinal, hasilnya `null`. Numerator dan denominator untuk persentase dihitung sebagai hitungan atau desimal exact. Persentase JSON dibulatkan hingga 12 angka desimal.
- **UC-06.** `work_order_materials` adalah sumber kebutuhan material. Repository membaca qty/UOM, ID sumber tabel dan timestamp yang tersedia, dengan filter exact `work_order_ref` dan `material_code`. Scope gudang, mode, dan material master diterapkan pada SQL. Cursor terikat ke scope serta filter dan memakai tie-breaker ID. `data_status=UJI` dan `contract_status=CANDIDATE` terpisah. Kebutuhan 30 PCS tidak menghasilkan estimasi ketersediaan, shortage, reservation, allocation, atau production readiness. Asal eksternal di luar record tabel belum tersedia.

### Register definisi dan status

Asal rumus untuk seluruh baris adalah [PRD, definisi metrik SRC-09 §6.6](../../development-docs/03_PRODUCT_REQUIREMENTS_DOCUMENT.md). Register runtime menyimpan versi, grain, populasi, anchor periode, eligibility, eksklusi, numerator, denominator, unit, rounding, dan toleransi apabila berlaku. Status berikut menunjukkan cakupan yang terverifikasi. Formula produksi dan populasi resmi tetap memerlukan pengesahan.

| Metrik | Populasi, aturan dan status |
|---|---|
| OTD-R | FINAL eligible dengan completion pada atau sebelum requested date / FINAL eligible untuk R. Requested date immutable. **BLOCKED** karena bukti completion fisik belum tersedia. |
| OTD-C | FINAL eligible dengan completion pada atau sebelum janji efektif yang sah sebelum completion / FINAL eligible untuk C. Janji awal masih tersedia sebagai diagnostik. **BLOCKED** pada bukti completion fisik. |
| Quantity Mismatch Rate | FINAL SHORT atau OVER / FINAL dengan expected positif dan receipt aktif sebanding, cohort tanggal closing UJI. Penanda closing kuantitas nol tanpa receipt lain memberikan penanda tidak ada observasi untuk KPI. **Terverifikasi UJI** dengan toleransi 0. |
| S-FILL | Σmin(received aktif, expected) / Σexpected per supplier + material + UOM, untuk FINAL comparable. Exact numerator/denominator dan jumlah overdelivery tersedia. Pemenuhan capped 100% dapat muncul bersamaan dengan mismatch OVER. **Terverifikasi UJI**. |
| S-LEAD | Mean hari kalender WIB dari release ke completion. Release hilang atau urutan tanggal invalid tidak eligible. **BLOCKED** pada bukti completion fisik. |
| S-CHANGE | Hitung event CHANGE sah dan terlihat, dalam periode event WIB dan scope. Future events dan perubahan setelah FINAL tidak dihitung. Jika histori commitment yang sah tidak tersedia, nilai null. **Terverifikasi UJI**. |
| I-VAR | Fisik − sistem per pasangan valid, exact dalam UOM yang sama. Summary net, absolute, positif dan magnitudo negatif dikelompokkan per UOM. **Terverifikasi UJI**. |
| I-EXACT | Matched / pasangan numeric valid, weighted terhadap total pasangan. Baris hilang, NOT_COUNTED, UOM mismatch dan di luar populasi tidak eligible. **Terverifikasi UJI**. |
| I-COVER | Pasangan valid / item snapshot STOCK dalam cakupan COUNT. Hasil dikeluarkan bila cakupan tidak dideklarasikan. Jumlah COUNT teramati, dihitung, belum dihitung dan hilang dilaporkan terpisah dari valid comparisons. **PARTIAL**, terverifikasi untuk populasi eksplisit UJI. |
| I-REPEAT | Jumlah material unik dengan discrepancy pada ≥2 cutoff eligible dalam periode, dengan UOM dan basis yang konsisten. Data missing tidak dianggap match. Window eksplisit atau rentang cutoff terpilih hingga `as_of`. **Terverifikasi UJI**. Periode baku resmi masih terbuka. |

### File, pembatasan query dan kompatibilitas

| Modul | Pemetaan |
|---|---|
| UC-04/05 | [Evaluation service](../../apps/api/src/modules/exception/inbound-evaluation.service.ts), [exception projection](../../apps/api/src/modules/exception/inbound-exception.ts), [exception routes](../../apps/api/src/modules/exception/inbound-exception.routes.ts), [notification routes](../../apps/api/src/modules/notification/inbound-notification.routes.ts), [loader inbound](../../apps/api/src/modules/inbound/inbound-observations.repository.ts), [assessment](../../apps/api/src/modules/inbound/inbound-assessment.ts). |
| UC-08 | [Source adapter](../../apps/api/src/modules/metrics/domain-metrics-source.ts), [supplier evaluation](../../apps/api/src/modules/metrics/supplier-evaluation.ts), [rumus supplier](../../apps/api/src/features/supplier-metrics/metrics.ts) dan DTO internal. |
| UC-14 | [Inventory repository](../../apps/api/src/modules/metrics/inventory-metric.repository.ts), [inventory evaluation](../../apps/api/src/modules/metrics/inventory-evaluation.ts), [resolver pasangan Phase 4](../../apps/api/src/modules/reconciliation/reconciliation-pair.repository.ts). |
| Registry dan API | [Metric registry](../../apps/api/src/modules/metrics/metric-registry.ts), [metrics routes](../../apps/api/src/modules/metrics/metrics.routes.ts). |
| UC-06 | [WO repository](../../apps/api/src/modules/work-order/work-order.repository.ts) dan [WO routes](../../apps/api/src/modules/work-order/work-order.routes.ts). |

Endpoint dan nama field utama dipertahankan. UC-04, UC-05 dan UC-06 menyediakan pagination. Summary exception tetap dihitung terhadap seluruh scope evaluator. UC-08 memiliki filter supplier, periode, `as_of`, serta pagination provenance dan grup S-FILL. UC-14 memiliki filter periode dan maksimal 100 cutoff per permintaan. Jika lebih, API meminta scope yang lebih sempit melalui `METRIC_SCOPE_TOO_WIDE`. Rincian I-VAR dan excluded dipaginasi. Riwayat ringkas UC-14 dibatasi 200 hasil, dengan riwayat lengkap tersedia lewat UC-13. Resolver membaca kandidat untuk semua cutoff yang diminta dalam satu query source scoped. Kandidat longitudinal dibaca dengan cursor PostgreSQL. SQL WO memakai indeks scope yang ada. Tidak ada cache, materialized view, perubahan schema, atau klaim threshold NFR.

Klien perlu menampilkan `null` sebagai tidak tersedia, membaca `insufficient_data`, basis waktu, dan populasi, serta mengikuti `next_cursor`. Field `summary.i_repeat.count` dapat bernilai null. ID notifikasi berubah sekali karena skema identitas kini stabil lintas tanggal evaluasi. API UC-06/08/14 untuk ACTUAL mengembalikan `SOURCE_NOT_AVAILABLE`. Nama field `latest_run_id` di UC-14 dipertahankan untuk ID run kanonik yang benar-benar dipilih. POST rekonsiliasi tetap membutuhkan `pair_fingerprint`; aksi simpan dari client lama masih PARTIAL. Perubahan frontend yang muncul di working tree selama Phase 5 dipertahankan.

Riwayat evaluasi metrik bersifat live. `as_of` membatasi waktu event inbound dan tanggal cutoff, sementara status versi persediaan berlaku ketika query dijalankan. Data terlambat atau revisi baru dapat mengubah hasil historical query. Reproducible published snapshot belum tersedia.

### Dependensi dan kesiapan Phase 6

Fakta assessment inbound, hasil persediaan eligible dan provenance run/row siap dipakai oleh pekerjaan backend Phase 6. Keputusan yang masih diperlukan meliputi bukti dan definisi completion fisik, otoritas read/unread notifikasi bila kelak diperlukan, populasi dan periode KPI resmi, data sumber WO produksi, dan persetujuan penyajian KPI ACTUAL. Phase 6 belum dimulai.

### Bukti eksekusi

| Perintah | Baseline ulang sebelum perubahan | Verifikasi Phase 5 |
|---|---|---|
| `npm run lint` | Exit 0 | Exit 0, 18 peringatan Vue dari perubahan frontend yang muncul selama pengerjaan |
| `npm run typecheck` | Exit 0 | Exit 0 |
| `npm run build` | Exit 0 | Exit 0 |
| `npm run test:unit -- --project api` | Exit 0, 393 lulus | Exit 0, 400 lulus, 0 gagal |
| `npm run test:integration`, `SIRIS_RUN_PG_IMPORT_TESTS=true` | Exit 0, 57 lulus, 12 skip | Exit 0, 58 lulus, 0 gagal, 12 skip |
| `npm run db:migrate` pada PostgreSQL UJI disposable | Exit 0, 001–022 | Exit 0, 001–022. Phase 5 tidak menambah migrasi |
| `git diff --check` | Exit 0 | Exit 2 pada whitespace di `apps/web/src/pages/NotFoundPage.vue:32` yang ada di perubahan frontend. Pemeriksaan scope backend, migrasi, tes, dan dokumen exit 0. |

Regresi Phase 1–4 lulus pada suite akhir, termasuk import preview/commit, scope, correction chain, closing race, pair fingerprint, dan riwayat rekonsiliasi. Suite Phase 5 menguji paritas UC-04/05, stable ID dan pagination notifikasi, koreksi 8→10 tanpa penghitungan ganda, backlog final-only pada fixture, metrik fisik unavailable, eksklusi UOM dan expected nol, I-VAR net nol dengan absolute 10, denominator I-EXACT/I-COVER terpisah, cutoff distinct, supersession dan ambiguity, filter WO, serta penolakan ACTUAL. Pengujian dan preflight berjalan pada database sintetis UJI. Sebanyak 12 destructive migration test tetap dilewati. Pemeriksaan database shared dan penerimaan ACTUAL belum dilakukan.

## Phase 6 — Evidence, audit, dan lineage

**PARTIAL.** Jalur evidence, audit, dan lineage lulus pada backend UJI dengan PostgreSQL dan penyimpanan privat lokal. Gate migrasi menyisakan dua kegagalan pada tes opt-in yang menjalankan ulang SQL mentah migrasi 019. Filesystem dan arsip shared/production, kebijakan retensi evidence, pemindaian malware institusional, serta backup/restore produksi masih belum diverifikasi. Phase 5 tetap PARTIAL pada bukti completion fisik dan cakupan COUNT. ACTUAL tetap nonaktif.

### Baseline dan temuan

Branch `feature/backend-logic-completion` diperiksa sebelum perubahan. Konteks berasal dari AGENTS.md, PRD lokal, aturan RBAC, PMD-16, PMD-17, V1/V2, state Phase 0–5 dan migrasi 001–022. `/areas/siris.md` belum ditemukan. PMD-16 mengizinkan bukti UJI **baris STOCK** dengan penyimpanan lokal privat, PDF/JPEG/PNG hingga 5 MiB, role Warehouse dan scope gudang. Batas itu juga berlaku untuk retry, metadata, unduh dan lineage.

Sebelumnya route evidence menulis file di dalam transaksi metadata, membaca hasil replay sebelum memeriksa akses target, dan mencoba menghapus file pada setiap rollback atau error COMMIT. Cleanup memilih seluruh file yang belum terlihat di metadata tanpa lantai usia, lease, atau tombstone. Penyimpanan privat, checksum dan validasi struktur sudah tersedia. Audit lama append-only tetapi rekonsiliasi baru menyimpan referensi run di JSON. Scope batch pada UC-15 tidak dapat membawa event rekonsiliasi ke kedua inputnya. Server hanya menutup HTTP dan pool, dan preflight browser tidak mengizinkan `Idempotency-Key`.

### State machine, transaksi, dan file

| State | Perilaku |
|---|---|
| `UPLOADING` | Authorize stock line COMMITTED dan simpan intent dengan UUID file final/staging, fingerprint request, scope, key dan lease. Multipart dipisahkan ke direktori sementara privat per request dan dibersihkan dalam `finally`. File ditulis ke staging privat di luar transaksi metadata. |
| `PENDING_FINALIZE` | Setelah struktur, tipe, ukuran, dan checksum diperiksa, metadata pending, task dan hasil acceptance idempoten disimpan atomik. Worker mengambil lease dengan token melalui `FOR UPDATE SKIP LOCKED`. Unduh pending memberi `EVIDENCE_NOT_READY`. |
| `READY` | Worker mempublikasikan objek secara no-overwrite pada filesystem yang sama, memverifikasi objek final, lalu memperbarui status dan success audit secara atomik dengan compare-and-set lease. Unduh memeriksa ulang scope serta integritas byte. |
| `FAILED` | Integritas final yang tidak cocok atau retry yang habis menghasilkan status gagal. Objek final yang tepat dapat dipakai ulang pada retry. Job sebelum acceptance dapat diajukan kembali dengan key yang sama setelah lease berakhir. Retry upload tidak menimpa objek lain. |
| `LEGACY_UNVERIFIED` | Metadata historis disimpan tanpa backfill readiness. Unduh atau replay yang sah memverifikasi file lama sebelum menjadikan status READY. File hilang atau tidak cocok mencatat insiden integritas dan gagal diunduh. |

Satu intent per actor dan key menjaga replay sah, dan hash request mengikat gudang, target, nama aman, MIME, ukuran, dan checksum. Satu UUID intent menjadi ID evidence dan key final. Kehilangan respons COMMIT dicari melalui identitas yang sama. Jika hasil belum dapat dipastikan, file staging tetap dapat dipulihkan oleh worker setelah lease berakhir. Worker yang kalah lease tidak dapat memublikasikan READY. Metadata audit membedakan acceptance PENDING, business success, dan terminal failure. Digest hanya membuktikan byte tersimpan. Validasi media memakai allowlist, signature dan parser PDF/gambar, serta menolak fitur PDF aktif tertentu. Dokumen tidak diklaim bebas malware. [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)

Cleanup system actor menunggu usia file minimal 24 jam, memeriksa lease yang masih hidup, task pending, dan metadata yang merujuk objek. Tombstone durable diklaim di bawah lock per key sebelum pemeriksaan kembali identitas filesystem dan delete di luar transaksi. Penghapusan yang kehilangan acknowledgment dapat direkonsiliasi tanpa audit sukses ganda. Endpoint lama memproses orphan dengan owner scope yang terbukti pada assignment actor. Worker system yang menangani orphan tanpa scope menggunakan warehouse null. Tidak ada penghapusan otomatis evidence yang masih dirujuk. Log operasional menyajikan korelasi, queue age, jumlah pending/failed, attempts, integrity failure, dan status cleanup tanpa menyimpan path atau isi dokumen.

### Audit dan data lineage

Audit memakai actor USER atau SYSTEM, scope, outcome, timestamp, korelasi, identitas entity scoped, rules version, dan metadata allowlist. Audit sukses mutasi DB-only berjalan bersama perubahan dan hasil idempotensi di transaksi yang sama. Kegagalan pasti dapat dicatat terpisah. Commit yang tidak diketahui mengembalikan status recoverable tanpa audit sukses atau kegagalan definitif spekulatif. Trigger menjaga audit serta asosiasi batch dari UPDATE, DELETE, dan TRUNCATE biasa. Ini merupakan kebijakan append-only aplikasi.

`audit_event_batches` mengikat event rekonsiliasi ke kedua batch yang dipakai dan memverifikasi scope saat relasi dibuat. Referensi UUID tetap ada apabila batch UJI dibersihkan sesuai keputusan 009. Evidence terkait ke baris STOCK dan batch yang benar. UC-15 menampilkan batch, staging row, payload normalized sesuai schema, domain record, inbound anchor, supersession koreksi, penutup, reconciliation run, input STOCK/COUNT, line-level source, dan evidence yang terkait. Relasi yang belum terverifikasi diberi `UNKNOWN`; metadata audit lama dan revisi historis dipertahankan. Source row, run line dan event timeline memakai cursor scoped, dengan sublist run/evidence dibatasi dan indikator lanjut. Tanggal audit memakai awal hari WIB sampai awal hari berikutnya sebagai batas akhir eksklusif. Hasil KPI historis tetap bersifat live.

### Peta perubahan

| Modul | Berkas |
|---|---|
| Lifecycle UC-11 | [Evidence repository](../../apps/api/src/modules/evidence/evidence.repository.ts), [jobs dan idempotency](../../apps/api/src/modules/evidence/evidence-jobs.ts), [routes](../../apps/api/src/modules/evidence/evidence.routes.ts), [file policy](../../apps/api/src/modules/evidence/evidence-policy.ts), [validasi struktur](../../apps/api/src/modules/evidence/evidence-structure.ts), dan [private storage](../../apps/api/src/modules/evidence/private-evidence-storage.ts). |
| Cleanup dan server | [Cleanup](../../apps/api/src/modules/evidence/evidence-cleanup.ts), [maintenance runtime](../../apps/api/src/modules/evidence/evidence-runtime.ts), [server.ts](../../apps/api/src/server.ts), [CORS](../../apps/api/src/app.ts), dan [request logger](../../apps/api/src/middleware/request-logger.ts). Saat shutdown server berhenti menerima request, menguras request dan worker aktif, lalu menutup pool. Kegagalan bind ditangani dengan exit code 1. |
| UC-15 | [Canonical audit repository](../../apps/api/src/audit/audit.repository.ts), [events projection](../../apps/api/src/modules/audit/audit-events.repository.ts), [lineage repository](../../apps/api/src/modules/audit/audit-lineage.repository.ts), [routes](../../apps/api/src/modules/audit/audit.routes.ts), serta writer impor dan rekonsiliasi. |
| Schema | [Migrasi aditif 023](../../database/migrations/023_evidence_lifecycle_audit_lineage.sql), [preflight baca-saja](../../database/preflight/evidence_audit.sql), dan [proposal inert 024](../../database/migrations/proposed/024_reconcile_idempotency_scope.sql). |

### Kompatibilitas dan keputusan tersisa

POST evidence tetap memberi HTTP 201 saat file sudah READY. Klien perlu memperlakukan HTTP 202 sebagai acceptance pending, menyimpan key yang sama untuk retry, dan membaca `GET /evidence/:id` sebelum mengunduh. Route cleanup lama tidak lagi menghapus file baru atau orphan global dari sesi gudang. CORS mengizinkan header `Idempotency-Key` dari origin yang dikonfigurasi. UC-15 mempertahankan offset dan menambah cursor, filter periode, entity, serta batch multi-input. Integrasi frontend rekonsiliasi tetap membutuhkan `pair_fingerprint`. Tidak ada perubahan frontend dari Phase 6.

Dry-run upgrade 022→023 mempertahankan satu evidence legacy, satu hasil idempotensi legacy yang masih cocok, dan satu audit dengan batch historis tak ditemukan. Preflight sebelum dan sesudah identik untuk baris legacy itu. Evidence tetap LEGACY_UNVERIFIED dan tidak ada batch association baru yang difabrikasi. Pemeriksaan arsip serta file shared menunggu akses dan otorisasi yang sesuai. Kebijakan retensi ACTUAL, bukti backup/restore, kebutuhan malware scanning dan kapasitas storage tetap perlu pernyataan pemilik sistem.

### Bukti eksekusi dan kesiapan

| Perintah | Hasil |
|---|---|
| `npm run lint` | Exit 0, 50 peringatan Vue dari frontend yang sudah ada. |
| `npm run typecheck` dan `npm run build` | Exit 0. |
| `git diff --check` | Exit 0 untuk workspace. Pemeriksaan backend juga exit 0. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --project api` | Exit 0, 403 lulus, 0 gagal, 0 skip. Origin disesuaikan dengan fixture browser pada tes auth. |
| `npm run test:integration` dengan `SIRIS_RUN_PG_IMPORT_TESTS=true` di cluster PostgreSQL disposable | Baseline exit 0, 58 lulus, 12 skip. Setelah Phase 6 exit 0, 66 lulus, 0 gagal, 12 skip. |
| `npm run test:integration` dengan `SIRIS_RUN_PG_IMPORT_TESTS=true` dan `SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS=true` di cluster PostgreSQL disposable lain | Exit 1, 76 lulus, 2 gagal, 0 skip. Reapply raw SQL pada instalasi baru dan upgrade 001 berhenti di migrasi 019 dengan `column "warehouse_id" of relation "idempotency_records" already exists`. Tes dan migrasi 019 dipertahankan. |
| `npm run db:migrate` dua kali pada database disposable yang sama | Exit 0. Pertama menerapkan 001–023. Pemanggilan kedua selesai tanpa menerapkan ulang migrasi. |
| `psql -f database/preflight/evidence_audit.sql` | Exit 0. Fixture akhir memiliki 8 evidence, 258 audit dan 3 referensi audit legacy tanpa batch yang dapat ditelusuri. Tidak ada mismatch scope evidence, duplikasi key, atau key nonkanonik pada fixture ini. |
| Smoke test `node apps/api/dist/server.js` pada loopback, tanpa koneksi database | HTTP health 200, konflik port `EADDRINUSE` exit 1, dan shutdown `SIGTERM` exit 0. |

Regresi foundation, import, inbound, inventory, KPI, dan notification lulus pada suite API dan integrasi reguler. Injeksi kegagalan memakai PostgreSQL serta direktori penyimpanan sementara, termasuk rollback acceptance, respons COMMIT hilang, lease berpindah, storage gagal, cleanup bersamaan, dan objek READY hilang. Pada penutupan Phase 6, uji reapply raw SQL untuk migrasi lama masih menjadi gate terbuka. Jalur UJI menyediakan state, fault injection, preflight, serta lineage untuk acceptance end-to-end Phase 7.

## Phase 7 — Backend finalization dan release candidate

**PARTIAL untuk penerimaan keseluruhan. Backend release candidate UJI lokal untuk scope yang diverifikasi.** Gate reapply yang tercatat pada Phase 6 terselesaikan. Fixture instalasi dan upgrade sekarang memakai runner versioned dengan ledger seperti CLI. Migrasi 001–023 tetap memakai SQL historis. Upgrade batas 018–023, rollback/retry, drift, data legacy, dan 12 opt-in lama lulus pada PostgreSQL disposable. Provisi role melindungi migration journal dari role aplikasi.

Verifikasi akhir mencatat 403 unit API, 82 integrasi opt-in tanpa skip, 2 smoke process, dan restore DB/evidence lengkap pada fixture UJI. Integrasi reguler mencatat 68 lulus dan 14 opt-in skip, termasuk dua skenario migrasi tambahan. API liveness dan readiness dipisahkan melalui `/health` dan `/ready`.

Semua 16 UC memiliki bukti. Kesiapan metrik OTD-R, OTD-C, S-LEAD dan I-COVER masih bergantung pada bukti completion fisik, approved definitions dan populasi COUNT. Phase 0–1 tetap PARTIAL pada cakupan dan sumber requirement. Phase 2–4 tetap PASSED pada scope UJI yang diverifikasi. Gate migrasi Phase 6 beres untuk UJI, sementara retention, scanning dan storage deployment tetap terbuka.

Suite web baseline menunjukkan 31 kegagalan. Kontrak dibekukan untuk handoff UJI termasuk `pair_fingerprint`, evidence HTTP 202, KPI NULL, cursor dan revalidation. Repo scanner mendeteksi dua pola token pada berkas lokal yang untracked dan di-ignore. Publikasi menunggu konfirmasi dan rotasi oleh pemilik bila token aktif. ACTUAL tetap nonaktif. Pemeriksaan/migrasi shared, persetujuan stakeholder, NFR resmi, frontend implementation dan browser UAT belum diselesaikan.

- [Backend Finalization Report dan Open Decision Register](SIRIS_BACKEND_FINALIZATION_REPORT.md)
- [Requirement Traceability Matrix](SIRIS_PHASE_7_TRACEABILITY.md)
- [Backend API Contract dan Frontend Handoff](SIRIS_BACKEND_API_CONTRACT.md)

## Phase 8 — Frontend foundation dan integrasi API v1

**PASSED untuk foundation dan kompatibilitas prioritas UJI yang diverifikasi.** Vue 3, Vue Router, Vite, design tokens Horizon SIRIS, route UC, dan kontrak backend v1 dipertahankan. Ini menjadi baseline implementasi workflow selanjutnya. ACTUAL tetap tertutup dan credential gate dari Phase 7 tetap terbuka. `/areas/siris.md` belum ditemukan. PRD DOC-03, SRS, RBAC, laporan finalisasi, matriks UC, open decisions dan kontrak API v1 menjadi rujukan.

### Peta arsitektur dan perubahan

| Bagian | Modul dan hasil |
|---|---|
| Transport | [ApiClient](../../apps/web/src/shared/api/client.ts) dipakai untuk JSON dan blob. Base URL, cookie, CSRF, structured error, status HTTP, pembatalan dan timeout berada di satu lapisan. Request mutasi yang kehilangan respons mempertahankan semantik outcome unknown dan tidak otomatis diulang. [Idempotency helper](../../apps/web/src/shared/api/idempotency.ts) dipakai oleh tiga workflow. |
| Sesi dan scope | [Session context](../../apps/web/src/shared/session/session-context.ts), [route guard](../../apps/web/src/router/access-guard.ts), dan [AppShell](../../apps/web/src/layouts/AppShell.vue). Sesi backend menjadi sumber role/assignment. Gudang aktif dipertahankan ketika masih sah. Shell mengganti instance halaman saat scope berubah. [useScopeRequests](../../apps/web/src/shared/composables/useScopeRequests.ts) membatalkan channel aktif dan mengabaikan respons terlambat, termasuk ketika transport mengabaikan abort. Respons 401 dari sesi lama tidak membersihkan sesi baru. |
| Query dan proyeksi | Halaman inbound, WO, audit, inventory metrics, dan history menghapus data/selection scoped, memutus request, serta memuat ulang sesuai warehouse/mode. Audit memakai `next_cursor` dari filter yang diterapkan. Cursor history dan rekonsiliasi diteruskan opaque dan dimulai ulang setelah scope berubah. KPI memakai nilai nullable, eligibility, exclusion, planned population gap dan time basis dari server. [Format kuantitas](../../apps/web/src/shared/display/format.ts) mempertahankan digit decimal yang dikirim sebagai string. |
| Rekonsiliasi | [ReconciliationPreviewPage](../../apps/web/src/pages/inventory/ReconciliationPreviewPage.vue) memakai ID pasangan server serta `pair_fingerprint`, dengan `can_commit` sebagai gate. Perubahan pilihan membatalkan hasil preview. `PAIR_STALE` membatalkan save hingga preview eksplisit dimuat ulang. Satu submission aktif dan satu key dipertahankan saat retry outcome unknown pada fingerprint yang sama. Ringkasan menggunakan diagnostics server. |
| Evidence | [EvidenceArchivePage](../../apps/web/src/pages/inventory/EvidenceArchivePage.vue) menampilkan 202 sebagai pending, status terminal, dan aksi unduh khusus READY. Poll detail maksimal 10 request dengan jeda 2 detik sesudah setiap respons. Polling dibatalkan saat scope berubah, unmount, status terminal, atau akses hilang. Retry upload yang sama mempertahankan key selama file dan target masih sama. |
| Impor | [ImportWorkflowPanel](../../apps/web/src/components/patterns/ImportWorkflowPanel.vue) memakai preview revision dan warning hash. Form menutup opsi commit saat revisi lama, invalid, expired, atau stale. Status invalid menampilkan validation issue, termasuk duplikat. Revalidasi membuat preview baru melalui API. Metadata basis inventory pada JSON fixture diteruskan, termasuk revisi pasangan STOCK/COUNT. |
| Design dan test | BaseInput/BaseSelect memakai token focus untuk mempertahankan indikator keyboard. Vitest web melepas komponen/timer seusai tes. Smoke browser UJI memakai harness disposable dan [backend-v1.smoke.mjs](../../apps/web/tests/backend-v1.smoke.mjs). |

### Root cause 31 kegagalan baseline

Baseline yang direproduksi mencapai **213 lulus dan 31 gagal** dari 244 tes, dengan lint **50 peringatan Vue dan 0 error**. Nama UC tetap di route/matriks. Assertion teks yang terdampak memeriksa label baru secara spesifik. Assertion payload tetap memeriksa field dan code aktual.

| Area | Gagal baseline | Temuan dan penanganan |
|---|---:|---|
| AppShell | 9 | Tes mengasumsikan label dan grup lama serta tombol logout tampil tanpa membuka menu pengguna. Tes sekarang membuka menu dan memeriksa navigasi role, switching gudang, logout berhasil, 401, gagal jaringan, dan pencegahan request ganda. |
| Audit | 3 | Kode action ditampilkan sebagai label. Event legacy dan empty state masih diuji, termasuk filter machine code dan row aktual. |
| Evidence | 1 | Satu fixture dipakai untuk dua endpoint dengan payload berbeda. Test kini memisahkan snapshot/list/detail dan memicu input file. Flow nyata memakai lifecycle READY, pending, dan terminal failure sesuai kontrak. |
| Exception | 1 | Ekspektasi kode mentah berbahasa Inggris sudah tidak sesuai label UI. Test tetap memeriksa event dan kategori variasi waktu/jumlah. |
| Riwayat inbound | 4 | Judul, format tanggal WIB, kode ringkas, selektor kosong, serta label warning mengalami perubahan UI. Tes tetap memeriksa requested date, promise efektif, event INITIAL/CHANGE dan tidak adanya aksi mutasi. |
| KPI inventory | 2 | Mock memakai format I-VAR lama berbasis `runs` dan payload penolakan lama. Fixture sekarang mengikuti `summary`, `variance_items`, `excluded_items`, `pagination` serta error API v1. Tes membedakan 0% sah, NULL, dan sumber unavailable. |
| Rekonsiliasi | 2 | Test menunggu label kode mentah dan menganggap save langsung bisa dilakukan. Implementasi menambah langkah preview pasangan, menyimpan fingerprint, mencegah submit ganda, dan mengharuskan preview ulang saat stale. |
| Impor | 7 | Mock FIFO mengira GET berikutnya selalu preview, padahal stage juga memuat ulang histori. Test menggunakan mock per route dan mengonfirmasi dialog Vue. Implementasi memvalidasi payload preview, timestamp expiry, stale revision dan cakupan warning hash. |
| Design tokens | 2 | Outline dan jarak focus menggunakan literal piksel. Diganti dengan token focus yang tersedia. |

Bug scope dan pending diperiksa sebagai regresi tambahan. Bukti mencakup abort dan late reply, sesi lama 401, timeout transport, evidence HTTP 202, polling terminal dan bounded, stale fingerprint, stale preview, warning hash, preview invalid duplikat, serta variance NULL ketika UOM tidak sebanding.

### Bukti eksekusi

| Perintah | Hasil aktual |
|---|---|
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --project web --reporter=dot` | Baseline exit 1, 213 lulus dan 31 gagal. Setelah Phase 8 exit 0, 256 lulus, 0 gagal, 0 skip. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --project api --reporter=dot` | Exit 0, 403 lulus, 0 gagal, 0 skip. |
| `bash scripts/test-backend-release.sh opt-in` | Exit 0, 82 lulus, 0 gagal, 0 skip. PostgreSQL disposable menerapkan migrasi 001–023. |
| `bash scripts/test-backend-release.sh restore` | Exit 0, 1 tes restore backend terpilih lulus, 13 tes di luar seleksi dilewati. Verifikasi ulang 13 tabel, 89 PK/FK dan satu evidence READY beserta checksum. |
| `env SIRIS_BROWSER_BIN='<path Chrome>' bash scripts/test-backend-release.sh frontend` | Exit 0, satu smoke scenario. Chrome headless, Vite, API dan PostgreSQL asli di loopback dengan akun/storage UJI disposable. |
| `npm run lint`, `npm run typecheck`, `npm run build`, `git diff --check` | Semua exit 0. 50 peringatan existing hanya `vue/max-attributes-per-line`. Atribut aksesibilitas tetap dipertahankan. Tidak ada warning lint baru. |

Smoke browser meliputi direct navigation tanpa sesi, login Warehouse, impor STOCK dan COUNT dengan basis kompatibel, validasi/commit, preview lalu POST pasangan dan fingerprint, evidence HTTP 201 READY dan unduh privat, KPI insufficient data, ACTUAL `SOURCE_NOT_AVAILABLE`, perpindahan gudang, dan sesi dicabut oleh fixture. HTTP 202, FAILED, recovery dan penghentian polling diverifikasi dengan component/transport tests, sementara fault injection backend tetap ada pada suite integrasi.

### Kesiapan Phase 9

Foundation dan tiga blocker prioritas siap dilanjutkan ke penyempurnaan workflow. Workflow impor yang ada tetap memakai JSON fixture. Dukungan operasional CSV/XLSX dari UI dan acceptance browser seluruh 16 UC berada di scope fase selanjutnya. Definisi KPI bisnis dan sumber ACTUAL yang terbuka pada Phase 7 tetap berlaku. File lokal pada credential gate tidak diakses dan rotasi belum dibuktikan. Phase 9 belum dimulai.

## Phase 9 — Workflow operasional frontend

**PASSED untuk scope operasional UJI yang diverifikasi.** Baseline Phase 8 terulang pada branch `feature/backend-logic-completion` dengan 256 tes web, 403 tes unit API, dan 82 tes PostgreSQL lulus. Pemeriksaan merujuk pada PRD DOC-03, SRS DOC-04, aturan RBAC, kontrak API v1, handoff, dan open decision register. `/areas/siris.md` belum tersedia. Perubahan Phase 9 berada di frontend, tes browser, dan dokumen ini.

### Peta operasional dan berkas

| UC dan entry point | Input, API, dan pengalaman pengguna | Berkas utama |
|---|---|---|
| UC-16 serta UC-01/02/03/09/10 melalui halaman impor | Jenis, gudang, mode, berkas JSON fixture atau CSV/XLSX, dan metadata dari kontrak. Upload masuk `POST /imports`, lalu validasi dan baca `/imports/:id/preview`. UI menampilkan revisi, ringkasan, error pemblokir, warning, serta baris terdampak. Saat commit, frontend mengirim `preview_fingerprint` dan `warning_set_hash` jika diwajibkan. Revisi dikonfirmasi ulang saat berubah. Status belum diketahui dapat dicek melalui recovery. Retry payload identik memakai key yang sama selama konteks aktif. Pemulihan stale menggunakan `GET` dan `POST /imports/:id/recovery` sebelum review dan commit baru. Batch yang dibuka dari riwayat memakai referensinya sendiri. | [ImportWorkflowPanel](../../apps/web/src/components/patterns/ImportWorkflowPanel.vue) |
| UC-01/02/03/07 melalui Riwayat Inbound | Referensi per inbound line, tanggal evaluasi `as_of` WIB, `GET /inbound/history` dan assessment dari `GET /inbound/exceptions`. Tanggal kebutuhan, janji awal, serta janji efektif ditampilkan terpisah. Pengguna melihat progres OPEN, hasil FINAL, koreksi dan event asal, penutupan administratif, serta bukti kedatangan fisik yang belum tersedia. Cursor lama yang ditolak dapat dimulai ulang. Histori dapat dibuka dari impor, dan navigasi ke impor penerimaan tersedia untuk inbound OPEN sesuai role. | [InboundHistoryPage](../../apps/web/src/pages/inbound/InboundHistoryPage.vue) |
| UC-09/10 melalui review STOCK dan COUNT | STOCK membedakan QTY AKHIR dan QTY TERSEDIA. COUNT menampilkan nol yang dihitung, belum dihitung, dan kuantitas observasi yang tidak tersedia. ID cutoff, batch, basis, dan revisi tampil bila tersedia dari input atau API. Status missing atau di luar populasi ditampilkan saat backend menerbitkannya pada hasil rekonsiliasi. | [ImportWorkflowPanel](../../apps/web/src/components/patterns/ImportWorkflowPanel.vue), [StockBalancePreview](../../apps/web/src/components/patterns/StockBalancePreview.vue), dan [tipe preview](../../apps/web/src/shared/import/stock-preview-types.ts) |
| UC-12 melalui Rekonsiliasi | Opsi cutoff dan pasangan dari snapshot STOCK serta sesi COUNT, dengan cursor masing-masing. Preview melalui `GET /inventory/reconciliation` menampilkan cutoff terpilih, fallback, basis dan revisi sumber, serta selisih per UOM. Pair ambigu atau tidak lengkap memberi petunjuk pemilihan yang sah. Save mengirim ID pasangan dan `pair_fingerprint` yang diterbitkan preview ke `POST /inventory/reconciliations`. Perubahan pilihan atau `PAIR_STALE` menuntut preview baru. Link hasil membuka run yang benar-benar tersimpan. | [ReconciliationPreviewPage](../../apps/web/src/pages/inventory/ReconciliationPreviewPage.vue) dan [formatter status](../../apps/web/src/shared/display/format.ts) |
| UC-13 melalui Riwayat Rekonsiliasi | Filter tanggal WIB, cursor daftar, dan detail per run dengan cursor baris. Cutoff, kedua batch, revisi, aturan, dan status historis dibaca dari `GET /inventory/reconciliations/:runId`. `SUPERSEDED_SOURCE` memakai hasil tersimpan. Respons detail diperiksa terhadap gudang aktif dan permintaan lama dibuang saat scope berubah. | [ReconciliationHistoryPage](../../apps/web/src/pages/inventory/ReconciliationHistoryPage.vue) |
| UC-11 melalui Arsip Bukti | Target aktual adalah baris STOCK, disertai snapshot, cutoff, dan batch jika tersedia. HTTP 202 tetap pending. Pengguna dapat memeriksa status melalui `GET /evidence/:id` setelah polling terbatas, dan hanya dapat mengunduh saat READY. Polling berhenti saat terminal, perpindahan scope, sesi berakhir, atau halaman dilepas. FAILED menampilkan ID bukti untuk tindak lanjut. | [EvidenceArchivePage](../../apps/web/src/pages/inventory/EvidenceArchivePage.vue) |

Error dan status memakai teks dan status aksesibel. Input lama, selection, cursor, dan respons terlambat dibatalkan atau dibuang saat scope berubah. Angka domain mengikuti representasi exact dari API. Approval untuk basis ACTUAL dan populasi COUNT tetap mengikuti open decision register. Field dan respons menggunakan [kontrak backend v1](SIRIS_BACKEND_API_CONTRACT.md).

### Bukti eksekusi

| Perintah | Hasil |
|---|---|
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --project web --reporter=dot` | Exit 0. Baseline 256 lulus. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --reporter=dot` | Exit 0 dengan izin bind loopback. 267 tes web dan 403 tes API lulus, 0 gagal, 0 skip. Percobaan awal tanpa izin bind menghasilkan 31 kegagalan HTTP API karena `listen EPERM`. Tidak ada kegagalan saat menggunakan konfigurasi yang mengizinkan loopback. |
| `bash scripts/test-backend-release.sh opt-in` | Exit 0, 82 lulus, 0 gagal, 0 skip. Runner menerapkan migrasi 001–023 pada PostgreSQL disposable. |
| `env SIRIS_BROWSER_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' bash scripts/test-backend-release.sh frontend` | Exit 0. Chrome headless, Vite, API v1, PostgreSQL, dan storage UJI disposable. |
| `npm run lint`, `npm run typecheck`, `npm run build`, `git diff --check` | Exit 0. Peringatan format Vue turun dari 50 menjadi 23 setelah penataan template pada berkas dalam scope. Tidak ada peringatan build baru. |

Smoke browser memverifikasi login Purchasing dan Warehouse, kelima impor, penolakan duplikat EXPECTED, koreksi 8 menjadi 10, perubahan `as_of`, FINAL SHORT, dan waktu pengiriman fisik yang belum diketahui. Smoke juga memverifikasi STOCK CSV dengan QTY TERSEDIA terpisah, COUNT nol dan NULL, `PREVIEW_STALE` setelah perubahan cutoff, pemulihan dan commit revisi baru, fallback cutoff rekonsiliasi, POST dengan fingerprint, detail run, upload evidence HTTP 201 dan unduh, KPI nullable, isolasi scope, penolakan ACTUAL, dan sesi yang dicabut. [Smoke browser UJI](../../apps/web/tests/backend-v1.smoke.mjs)

Component test mencakup batch 120 warning, pembatalan acknowledgment, duplicate submit, replay commit dengan payload dan key yang sama, pagination sumber dan timeline, PAIR_STALE, ringkasan mixed UOM, run superseded, respons detail lama setelah scope berganti, bukti pending HTTP 202, FAILED, status manual, unduh 403, serta penghentian polling. [Tes impor](../../apps/web/src/tests/UjiInboundImportPage.spec.ts), [tes inbound](../../apps/web/src/tests/InboundHistoryPage.spec.ts), [tes rekonsiliasi](../../apps/web/src/tests/ReconciliationPreviewPage.spec.ts), [tes histori run](../../apps/web/src/tests/ReconciliationHistoryPage.spec.ts), dan [tes bukti](../../apps/web/src/tests/EvidenceArchivePage.spec.ts).

### Keterbatasan dan kesiapan Phase 10

- Smoke Chrome memakai CSV dan JSON. Parser XLSX tercakup dalam suite backend. Jalur unggah XLSX melalui browser masih perlu acceptance tersendiri.
- Smoke evidence menghasilkan HTTP 201. HTTP 202 dan FAILED memiliki bukti component test, dan recovery storage tercakup di suite PostgreSQL. API v1 tidak menyediakan aksi retry terminal bagi pengguna.
- API riwayat impor mengembalikan daftar per pemilik dengan batas jumlah item tanpa cursor. Saat membuka kembali preview, basis sumber hanya dapat ditampilkan jika tersedia dari data yang dikembalikan. Pemilihan cutoff impor tabular memakai ID cutoff UJI yang sah. Pencarian timeline berlaku pada halaman yang sudah dimuat, dan assessment yang lebih jauh mengikuti cursor.
- Bukti penerimaan fisik, definisi KPI yang terbuka, sumber ACTUAL, credential gate dan UAT stakeholder tetap terbuka. Modul UC-04/05/06/08/14/15 siap melanjutkan tahap presentation Phase 10 berdasarkan kontrak yang sama.

## Phase 10 — Dashboard dan penyajian bisnis

**PASSED untuk dashboard dan penyajian bisnis pada scope UJI yang diverifikasi.** Pemeriksaan dimulai pada `feature/backend-logic-completion`. Baseline unit menghasilkan 267 tes web dan 403 tes API lulus, dengan 23 peringatan format Vue. Rujukan yang tersedia meliputi AGENTS, PRD DOC-03, aturan bisnis DOC-05, [kontrak API v1 dan handoff](SIRIS_BACKEND_API_CONTRACT.md), [register KPI dan keputusan terbuka](SIRIS_BACKEND_FINALIZATION_REPORT.md#register-kpi-dan-keputusan-terbuka), dan [matriks verifikasi UC](SIRIS_PHASE_7_TRACEABILITY.md). `/areas/siris.md` belum tersedia. Halaman mempertahankan Vue, layout, dan token desain SIRIS.

### Arsitektur informasi dan perubahan

| Halaman dan peran | Keputusan yang didukung dan jalur investigasi |
|---|---|
| [Beranda](../../apps/web/src/pages/HomePage.vue) · Semua peran dengan sesi UJI | Memilih gudang dan tanggal evaluasi WIB. Ringkasan menampilkan inbound unik yang perlu perhatian, kecocokan inventori dengan denominator, mismatch supplier dengan cohort FINAL sebanding, serta ketersediaan catatan WO sesuai akses. Tiap panel memuat sumbernya sendiri. Kegagalan satu sumber tetap dapat dibaca bersama hasil sumber lain. Pintasan mengarah ke halaman dan periode terkait. Tanggal evaluasi dibedakan dari waktu pembaruan sumber, yang belum diterbitkan secara seragam oleh API. |
| [Exception inbound](../../apps/web/src/pages/inbound/InboundExceptionsPage.vue) · Purchasing, Warehouse | Membaca total inbound unik dari API dan kategori terpisah. Keterlambatan final diberi basis penutupan administratif. Jumlah tidak sebanding dan keterbatasan data tampil terpisah dari exception yang terkonfirmasi. Referensi inbound membuka [riwayat](../../apps/web/src/pages/inbound/InboundHistoryPage.vue) menggunakan ID, gudang, dan tanggal evaluasi. Pencarian dan filter kategori lokal bekerja pada halaman yang sudah dimuat. |
| [Pemberitahuan](../../apps/web/src/pages/inbound/InboundNoticesPage.vue) · Purchasing, Warehouse | Memfilter kategori, status, dan tanggal melalui API. ID stabil menjaga baris tetap unik ketika memuat halaman lanjutan. Notifikasi waktu mengikuti hasil proyeksi exception. Tautan menuju riwayat inbound dengan scope dan tanggal yang sesuai. |
| [Kebutuhan material WO](../../apps/web/src/pages/materials/WorkOrdersPage.vue) · Purchasing, Production | Melihat jumlah kebutuhan per referensi WO, material, dan UOM, dengan filter exact serta cursor. Timestamp dan ID catatan sumber dapat diperiksa. Status sumber unavailable punya pesan sendiri. |
| [Metrik supplier](../../apps/web/src/pages/inbound/SupplierMetricsPage.vue) · Purchasing, Management | Memilih supplier, periode, dan `as_of`. Konteks eligibility, eksklusi, denominator, dan anchor berada di rincian tiap KPI. OTD-R, OTD-C, dan S-LEAD fisik berstatus belum tersedia jika bukti fisik belum diketahui. Backlog OPEN overdue memakai cohort tanggal kebutuhan. S-FILL dan pecahan desimal exact ditampilkan per grup UOM. Pada role Purchasing, rincian dapat membuka riwayat inbound. |
| [Metrik inventori](../../apps/web/src/pages/inventory/InventoryMetricsPage.vue) · Warehouse, Management | Meninjau selisih bersih, absolut, positif, magnitudo negatif, dan jumlah material berselisih per UOM. I-EXACT menunjukkan denominator pasangan sebanding. I-COVER menunjukkan batas populasi COUNT. I-REPEAT memakai assessment longitudinal server. Cutoff yang dikecualikan dan run historis dibedakan dari input kanonik. Tautan varians membuka [run tersimpan](../../apps/web/src/pages/inventory/ReconciliationHistoryPage.vue). |
| [Audit](../../apps/web/src/pages/AuditEventsPage.vue) dan [penelusuran sumber](../../apps/web/src/components/patterns/AuditLineagePanel.vue) · Warehouse | Memfilter periode WIB, outcome, batch, dan entitas. Sistem, pengguna, pending, replay, gagal, dan hubungan historis belum diketahui tampil berbeda. Run mempertahankan kedua batch STOCK dan COUNT serta baris sumber yang tersedia. Tautan bukti berizin membuka [arsip bukti](../../apps/web/src/pages/inventory/EvidenceArchivePage.vue) dengan pemeriksaan gudang. Tampilan audit memakai field terstruktur dan konteks jumlah yang diizinkan. |

[Pagination scoped bersama](../../apps/web/src/shared/composables/useScopedCursorList.ts) meneruskan cursor opaque dengan filter yang menghasilkan cursor tersebut. Permintaan lama dibatalkan saat filter, gudang, mode, atau sesi berubah. Dashboard memakai permintaan terbatas per panel dan data lama dibuang saat scope berubah. Format tanggal memakai WIB. Kuantitas desimal tetap mengikuti representasi server. Tabel terpisah per UOM dipilih untuk menjaga angka exact. Filter dapat dikirim dari keyboard, tabel lebar dapat digeser, status tersedia dalam bentuk teks, dan fokus berpindah ke judul penelusuran audit lalu kembali ke pemicu saat ditutup.

### Verifikasi

| Perintah | Hasil aktual |
|---|---|
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --reporter=dot` | Exit 0 dengan izin bind loopback. 681 lulus, terdiri dari 278 tes web dan 403 tes API. 0 gagal, 0 skip. Run web terpisah melalui `--project web` juga menghasilkan 278 lulus. |
| `bash scripts/test-backend-release.sh opt-in` | Run pertama exit 1, 81 lulus dan satu tes evidence cleanup melihat satu audit sukses scoped tambahan. Run ulang pada cluster UJI baru exit 0, 82 lulus, 0 gagal, 0 skip. Backend dan tes integrasi berasal dari baseline yang sama. |
| `env SIRIS_BROWSER_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' bash scripts/test-backend-release.sh frontend` | Exit 0. Chrome headless, Vite, API v1, PostgreSQL dan private storage pada UJI disposable. |
| `npm run typecheck` dan `npm run build` | Exit 0. |
| `npm run lint` | Exit 0. Peringatan format Vue yang tersisa dari Phase 9 turun dari 23 menjadi 0. |
| `git diff --check` | Exit 0. |

Tes komponen memverifikasi scope dan error parsial dashboard, total exception unik, notifikasi terdeduplikasi, kuantitas WO dan filter cursor, OTD nullable beserta backlog, I-VAR net nol dan campuran UOM, denominator I-COVER, hubungan dua batch, lineage tidak diketahui, serta penolakan akses. [Tes dashboard](../../apps/web/src/tests/HomePage.spec.ts), [daftar operasional](../../apps/web/src/tests/BusinessLists.spec.ts), [audit](../../apps/web/src/tests/AuditEventsPage.spec.ts).

Smoke Chrome memeriksa hitungan dashboard terhadap API dan jumlah inbound FINAL fixture di PostgreSQL, akses dari exception dan notifikasi ke inbound, nilai supplier nullable dan backlog, I-VAR per UOM, kedua batch rekonsiliasi melalui lineage, serta navigasi ke evidence berizin. Pada viewport 390 px, smoke menggunakan pemilih gudang mobile, memeriksa KPI supplier dan kebutuhan WO 30 PCS tanpa overflow dokumen, serta memakai keyboard untuk menerapkan filter. Skenario Phase 9 tetap melewati lima impor, pemulihan preview stale, koreksi, fingerprint, evidence HTTP 201 dengan unduh, pergantian gudang, dan pencabutan sesi. [Smoke browser lokal](../../apps/web/tests/backend-v1.smoke.mjs)

### Batas penerimaan dan kesiapan Phase 11

- Fase ini memakai API v1 dan sumber UJI. Data fisik untuk OTD-R, OTD-C, dan S-LEAD belum terverifikasi. I-COVER memerlukan populasi COUNT yang dideklarasikan. Credential gate dan sumber ACTUAL tetap terbuka.
- Verifikasi sistem seluruh 16 UC, acceptance browser XLSX, evidence 202 hingga READY melalui browser, matriks penuh role/gudang/mode, dan UAT stakeholder masuk Phase 11. Sejarah UJI dibaca live menurut tanggal evaluasi dan mengikuti revisi sumber server.

## Phase 11 — System integration dan kesiapan UAT

- **Status PARTIAL.** Gate penerimaan 9/10 pada cakupan yang dicantumkan. Demo UJI dan pengajuan UAT siap. Credential gate, acceptance stakeholder, ACTUAL, dan deployment produksi masih terbuka.
- Chrome terhubung ke Vite, API v1, PostgreSQL 18.6 dan storage privat disposable. Seluruh 16 UC, lima impor XLSX, golden scenarios, serta evidence HTTP 202 melalui satu kegagalan finalisasi, retry, READY dan unduhan dengan checksum cocok telah diverifikasi. Verifikasi lokal PostgreSQL 16.6 belum tersedia.
- Intermittent cleanup berasal dari klaim lintas direktori storage pada fixture PostgreSQL yang sama. Isolasi schema klaim menghasilkan 8/8 pengulangan lulus. Dialog commit kini mendukung fokus awal, navigasi Tab, Escape, dan pemulihan fokus.
- 278 tes web, 403 API, 82 PostgreSQL opt-in termasuk 12 migrasi, dua lifecycle server dan satu tes restore terpilih lulus. Status `npm run lint` exit 0 dengan 95 peringatan format Vue existing di working tree. Typecheck dan build lulus. Pemeriksaan tracked melaporkan 15 temuan tata kelola terkait berkas yang belum tracked atau sedang dipindahkan.
- OTD-R, OTD-C, dan S-LEAD menunggu sumber physical delivery. I-COVER menunggu populasi COUNT yang dideklarasikan. Register 29 FR dan 14 NFR masih SOURCE REQUIRED.

[Matriks dan hasil Phase 11](SIRIS_PHASE_11_ACCEPTANCE.md) · [Panduan demo dan skenario UAT](SIRIS_PHASE_11_UAT.md)

## Final release closure

Kandidat UJI pada working tree `feature/backend-logic-completion` telah direproduksi melalui salinan bersih dari baseline `c604941`. Technical verification UJI, rehearsal demo dan kesiapan pengajuan UAT berstatus PASSED. Hasil observer dan acceptance stakeholder berstatus NOT VERIFIED. ACTUAL dan produksi berstatus BLOCKED.

Regresi penutupan menuntaskan deadlock teardown pada fixture cleanup dengan tabel referensi yang lokal pada schema fixture. Tiga suite PostgreSQL opt-in lulus 82/82 setelah perubahan. Unit web 278 dan API 403 lulus. Browser 16 UC, lima jenis XLSX, HTTP 202 hingga READY, smoke proses, restore, typecheck, build dan diff check lulus. Lint exit 0 dengan 95 peringatan format. PostgreSQL 18.6 disposable diverifikasi. PostgreSQL 16.6 serta shared database belum diverifikasi.

Pemeriksaan kandidat lulus pada workspace dan index disposable. Keputusan untuk mencatat himpunan kandidat ke Git asli, penutupan credential gate, sign-off UAT dan sumber bisnis resmi tetap pada pihak berwenang.

[Laporan rilis final](SIRIS_FINAL_RELEASE_REPORT.md) · [Integritas repo](REPOSITORY_INTEGRITY_REPORT.md) · [Keterlacakan requirement](SIRIS_FINAL_REQUIREMENT_TRACEABILITY.md) · [Register keputusan](SIRIS_OPEN_DECISION_REGISTER.md)
