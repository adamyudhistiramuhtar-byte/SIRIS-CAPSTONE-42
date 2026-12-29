# SIRIS — Master Improvement Specification & Backend-First Execution Prompts
**Capstone Kelompok 42 | PT Harina Chemicals Industry**  
**Versi:** 2.0 — revisi scope 24 UC dan empat role, 27 Desember 2026 (WIB)  
**Repository acuan:** https://github.com/adamyudhistiramuhtar-byte/SIRIS-CAPSTONE-42  
**Branch target:** `development` sebagai baseline referensi; branch/commit kerja harus diperiksa pada Phase 00.  
**Status:** target pengembangan UJI, bukan hasil audit runtime terbaru, persetujuan mitra, atau hasil testing. Dokumen ini menggantikan instruksi versi 1.0 yang menempatkan Admin/Superadmin sebagai role kelima dan masih membatasi penomoran pada 16 UC.

---

## 0. Cara pakai — wajib dibaca sebelum eksekusi

1. Buka repository SIRIS yang sebenarnya di Codex dan letakkan dokumen ini sebagai referensi. Jangan membangun project baru atau menyalin mockup sebagai aplikasi terpisah.
2. Salin **satu blok prompt per phase**, mulai Phase 00; baca Bagian A sebagai sumber spesifikasi bersama. Jangan mengerjakan phase berikutnya tanpa handoff. Jika phase berhenti, lanjutkan phase yang sama, bukan mengulangi semua pekerjaan.
3. Phase 00–08: analisis statis dan implementasi backend/DB/kontrak/dokumentasi saja. **Dilarang menjalankan testing apa pun**: unit, integration, API, smoke, E2E, browser, build, lint, typecheck, migration execution/rollback, seed, server runtime, benchmark, curl, test DB atau membuat/mengedit suite tes untuk verifikasi. Boleh membaca source, skema, konfigurasi, existing test source, git status/log/diff, AGENTS.md, dan merancang test matrix secara dokumenter. Jangan menghapus existing tests. Jika sebuah hook akan menjalankan tes/build otomatis, jangan jalankan pada phase ini.
4. Phase 08 menghasilkan **BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED** hanya setelah seluruh logic backend untuk scope UJI yang wajib selesai secara statis. Phase **09 adalah gate testing backend pertama dan tunggal sebelum frontend**. Jalankan semua pengujian backend yang relevan sampai PASSED; bila gagal, perbaiki backend dan ulangi gate. Tidak boleh melanjutkan frontend bila ada FAIL/BLOCKED pada requirement wajib.
5. Phase 10–14 dikerjakan hanya setelah Phase 09 **BACKEND_PASSED** untuk revisi backend yang tepat. Tidak menjalankan testing/build/lint/typecheck/runtime selama implementasi frontend parsial. Phase 15 adalah gate frontend/E2E/regresi akhir. Bila backend perlu diubah, hentikan frontend, buka kembali backend gate Phase 09, bekukan revision/contract yang baru, baru lanjut.
6. Status implementasi tidak sama dengan PASSED. Jangan mengklaim ACTUAL, kesiapan produksi, stakeholder UAT, realtime atau dampak bisnis tanpa bukti terpisah. Tidak mengarang hasil wawancara, capability Erasoft, data operasional, nilai KPI, bukti, ataupun hasil pengujian.
7. Satu phase satu ledger; simpan di struktur dokumen repo yang sudah ada (contoh `development-docs/improvement/` bila konsisten). Sebutkan file aktual, keputusan, blocker, data prerequisite, kontrak, revisi, handoff. Tidak commit, push, merge, deploy, reset atau destruktif tanpa instruksi yang mengizinkan.
8. Baseline harus dipertahankan. Audit terlebih dahulu apakah fitur sudah tersedia, parsial, atau belum; perbaiki secara incremental. Tidak boleh menghapus UC lama, downgrade logic yang telah lulus, membuat entitas/API paralel tanpa alasan, atau mengubah rumus domain yang sudah disahkan.
9. Proposal upload masih memuat 23 UC dan beberapa referensi lama. Dokumen ini menyelaraskannya dengan keputusan terbaru dan diagram 24 UC. Phase 00 wajib melaporkan konflik dan membuat traceability; **jangan mengikuti versi lama secara literal** jika berlawanan dengan keputusan terkini di Bagian A.
10. Jika keputusan/phasing bertabrakan dengan source resmi, berhenti pada bagian terdampak, catat keputusan yang diperlukan, lanjutkan pekerjaan yang tidak bergantung padanya. Jangan mengubah scope sendiri.

### Roadmap

| Phase | Fokus | Area | Gate/status |
|---|---|---|---|
| 00 | Audit statis, lock 24 UC, FR/NFR, data, RBAC dan baseline | Repo/docs | BASELINE_LOCKED / BLOCKED |
| 01 | Fondasi schema/contracts, auth, RBAC empat role, administrasi oleh Management | Backend | IMPLEMENTED_NOT_TESTED |
| 02 | Pipeline impor, validasi, data issue, revisi berversi UC-17 | Backend | IMPLEMENTED_NOT_TESTED |
| 03 | Inbound, janji, penerimaan, inspeksi, histori, exception, referensi WO | Backend | IMPLEMENTED_NOT_TESTED |
| 04 | Master/movement/stock/count, rekonsiliasi, bukti, investigasi selisih | Backend | IMPLEMENTED_NOT_TESTED |
| 05 | UC-18–22 dan UC-24: kasus supplier, disposisi, retur, verifikasi, rekomendasi | Backend | IMPLEMENTED_NOT_TESTED |
| 06 | Event/outbox & notifikasi scoped, audit, integrasi antar-role, freshness | Backend | IMPLEMENTED_NOT_TESTED |
| 07 | Analytics, scorecard UC-23, dashboard/filters, laporan, output bisnis | Backend | IMPLEMENTED_NOT_TESTED |
| 08 | Finalisasi static backend dan dependency closure | Backend | BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED |
| **09** | **Gate backend tunggal: unit, integration, PG, API, security, migration, NFR** | **Backend QA** | **BACKEND_PASSED / FAIL / BLOCKED** |
| 10 | Shell, auth, design system, menu/route, UI states | Frontend | IMPLEMENTED_NOT_TESTED |
| 11 | Warehouse UI | Frontend | IMPLEMENTED_NOT_TESTED |
| 12 | Purchasing & Production UI | Frontend | IMPLEMENTED_NOT_TESTED |
| 13 | Management UI + fungsi administrasi di Management | Frontend | IMPLEMENTED_NOT_TESTED |
| 14 | Integrasi UI/UX, notifikasi, seluruh 24 UC dan finalisasi statis | Frontend | FRONTEND_IMPLEMENTATION_COMPLETE_NOT_TESTED |
| **15** | **Gate sistem final: frontend, E2E, full regression backend UJI** | **QA** | **SYSTEM_PASSED / FAIL / BLOCKED** |

---

# BAGIAN A — BASELINE YANG DIHARAPKAN (TO-BE)

## 1. Hirarki sumber dan keputusan terkini

Gunakan urutan acuan berikut; saat eksekusi, verifikasi isi aktual masing-masing:
1. Keputusan revisi terbaru dalam percakapan: 24 UC, UC-18 dipisah dari UC-24, verifikator UC-17 adalah Management, empat role, fungsi administrasi di Management (izin khusus), tidak ada register publik, notifikasi scoped semua role, dashboard, edit missing data, header tabel dan filter histori.
2. `Proposal_Capstone_Kelompok_42_REVISI-2.docx`: sumber spesifikasi BR-01–14, FR-01–50, NFR-01–20, deskripsi UC lama/baru. Bagian yang masih mengatakan 23 UC dan UC-18 menggabungkan dua fungsi harus diselaraskan dengan nomor 24 terbaru.
3. `Breakdown_Revisi_Proposal_SIRIS-2.pdf`: keputusan empat role, Management mengambil fungsi administratif; Production terbatas; indikator bersyarat data. 
4. Use case diagram terbaru (24 UC), fishbone revisi, notulensi evaluasi 21 Desember 2026 (teks chat yang diberikan).
5. Repository, migrations, existing assertions, contracts, AGENTS.md, reports. Untuk kondisi implementasi aktual, kode/revisi yang diinspeksi adalah sumber kebenaran. Jangan menganggap audit historis membuktikan branch sekarang PASSED.
6. Atlas 127 visual dan spesifikasi To-Be lama hanya referensi UX. Semua layar Superadmin pada atlas **dipindah menjadi sub-area Administration pada Management**; jangan membuat role kelima, jangan mengadopsi ilustrasi KPI sebagai data atau target resmi. Sumber lama yang menyebut admin terpisah atau target hanya 16 UC tidak berlaku.

| Keputusan | Target scope | Catatan |
|---|---|---|
| Jumlah UC | 24: UC-01–16 dipertahankan; UC-17–24 tambahan | Jangan renumber FR lama; UC-24 fungsi verifikasi fisik barang rusak |
| Role | Warehouse, Purchasing, Management, Production | Tidak ada SYSTEM_ADMIN/SUPERADMIN/ADMIN sebagai role/aktor terpisah |
| Administrasi | Management berizin khusus melakukan provisioning, role/scope, reset/disable dan audit administratif | Bukan privilege seluruh akun Management. Tidak ada public register |
| UC-17 | W/P pengaju domain masing-masing; Management berizin memverifikasi dan approve/reject | Persetujuan bukan edit langsung; server membentuk revision; pengaju != penyetuju; scope wajib |
| UC-18 | Warehouse mencatat kerusakan dan bukti/karantina | Tidak melakukan verifikasi final dalam UC-18 |
| UC-24 | Warehouse memverifikasi realisasi keputusan disposisi barang rusak secara fisik | Referensi keputusan UC-20/retur UC-21 bila relevan; tidak mengambil kewenangan Purchasing |
| UC-19 | Purchasing berkomunikasi dengan supplier di luar web dan mencatat bukti | Supplier bukan akun/aktor pengguna web |
| UC-23 | Management mengusulkan, Management berbeda yang berizin mengesahkan bobot/target | Two distinct user IDs, bukan cuma nama role; bila verifikator kedua belum ada, pending |
| Production | UC-06 read-only referensi WO dan permintaan koordinasi informasi (FR-50 usulan) | Tidak MRP, produksi otomatis, forecast atau transaksi; fitur risiko hanya jika sumber/metode disetujui |
| Realtime | Event setelah transaksi; UI freshness timestamp dan manual refresh; polling opsional berlabel | BR-14/NFR-19: **jangan label realtime** sebelum latency/konsistensi terukur; bukan realtime Erasoft |
| Dashboard/notifikasi | Must Have target sesuai revisi evaluator; notifikasi semua role secara relevan dan scoped | FR-47 & FR-49 di proposal semula Should Have, rekomendasi prioritas jadi Must Have. Catat perubahan pada traceability, jangan klaim dokumen telah diperbarui |
| ACTUAL | Tidak disahkan, tidak diaktifkan; UJI terisolasi | Wawancara, fit-gap, format sumber, SOP, target KPI dan approval production tetap keputusan mitra |

**Persetujuan mitra belum dibuktikan.** Rancangan operasional di atas dipakai sebagai target UJI berdasarkan arahan terkini. Pada Phase 00 catat status keputusan tim vs stakeholder. Blok khusus ACTUAL atau workflow yang tidak sah; jangan melonggarkan authorization karena personel UJI belum lengkap.

## 2. Positioning, pembeda dan business value

SIRIS adalah sistem pendamping Erasoft yang mengubah data menjadi insight, exception, penugasan, resolusi, dan evaluasi. Erasoft tetap system of record untuk transaksi resmi. SIRIS tidak melakukan pembuatan PO resmi, accounting, stock adjustment, picking/slotting, MRP, production planning, OCR evidence, direct DB writeback, atau automatic ERP writeback. File-based integration adalah baseline sampai capability, ekspor dan sumber di mitra terbukti. Jangan klaim Erasoft tidak memiliki fitur tertentu hanya karena belum diketahui.

| Fishbone/masalah yang diangkat dalam evaluasi | Solusi target | Output bisnis yang terlihat | Bukti outcome yang perlu diukur |
|---|---|---|---|
| Process/method: histori commitment dan exception belum terstruktur | Histori rencana/janji/aktual, deteksi final mismatch dan delay, UC-19/20 | Status, deviation, PIC, target, bukti, keputusan | Waktu mencari status & respons; kasus selesai |
| Data: snapshot/count berbeda waktu, missing data | Cutoff, UOM, lineage, UC-17 revisi non-destruktif | Validasi, exclusion reason, sebelum/sesudah, versi terverifikasi | Cakupan data, kualitas dan waktu koreksi |
| Reconciliation digital vs fisik belum terpadu | UC-09–14 + FR-43 kasus selisih | Selisih per material/UOM, investigasi, bukti, hasil verifikasi | Accuracy, repeated discrepancy, waktu resolusi |
| Information flow: W/P/Production/Management terpisah | Notifikasi dan tugas scoped setelah commit | Antrian tindakan berbasis role, perkembangan dan verifikasi | Latensi penyegaran, waktu tindak lanjut |
| Measurement: evaluasi supplier belum terukur | UC-08 dan UC-23, scorecard, UC-22 | KPI denominators, bobot/target berlaku, rekomendasi | Ketepatan dan jumlah sesuai, cakupan, outcome rekomendasi |
| System/technology: gap capability belum dibuktikan | Assessment Erasoft aktual, SIRIS complementary | Gap dan batas sistem eksplisit | Hasil demo/fit-gap dan UAT mitra |
| UX: beranda masih shortcut dan label teknis | Dashboard role, judul/header tabel, filter, drilldown | Insight yang langsung terlihat dan next action | Waktu menemukan informasi, task success, pemahaman label |

Keterkaitan adalah hipotesis rancangan, bukan temuan wawancara final. Tabel 4.1/4.2 menunggu bahan mitra; Tabel 4.37 gunakan kutipan asli notulen yang tersedia (bedakan evaluasi tim/dosen dan UAT mitra). Jangan mengarang angka KPI/benefit. Buat trace masalah → bukti → fishbone → FR/UC → output → acceptance → metode pengukuran. Penyelesaian kasus tidak berarti stok resmi berubah atau KPI historis otomatis membaik.

## 3. Traceability 24 UC (nomor target)

| UC | Nama fungsi target | Actor utama / pendukung | FR acuan | Output wajib |
|---|---|---|---|---|
| UC-01 | Mengimpor Referensi Inbound | P | FR-01,09–12 | EXPECTED valid, requested date, qty, source |
| UC-02 | Mengimpor Janji Supplier | P | FR-02,09–12 | INITIAL/CHANGE, old/new, event/effective time |
| UC-03 | Mengimpor Data Penerimaan | W | FR-03,09–12,45 | RECEIVING partial/final, inspeksi kondisi, referensi |
| UC-04 | Memeriksa Exception Inbound | W/P | FR-04,35 | Delay/quantity mismatch final; backlog OPEN terpisah; case link |
| UC-05 | Melihat Pemberitahuan Inbound | W/P baseline; perluasan M/R sesuai relevansi | FR-06,49 | Inbox, unread, actionable link, status pesan terpisah |
| UC-06 | Membaca Referensi Material WO | P/R; W import sumber bila tersedia | FR-05,28,50 | WO/material/inbound yang valid; read-only |
| UC-07 | Menelusuri Riwayat Inbound | W/P | FR-07,12 | Event history, filter kode barang/PO/supplier/tanggal/status |
| UC-08 | Melihat Metrik Supplier | P/M | FR-08,44 | Enam KPI existing + scorecard dari versi disahkan |
| UC-09 | Mengimpor Data Stok | W | FR-09–13,25–27 | Snapshot QTY AKHIR, cutoff, lineage; master/movement bila tersedia |
| UC-10 | Mengimpor Hasil Hitung Fisik | W | FR-14,16 | COUNT, zero vs not counted/missing |
| UC-11 | Mengarsipkan Bukti Kartu Stok | W | FR-15 | File evidence privat, link sumber dan status |
| UC-12 | Menjalankan Rekonsiliasi Stok | W | FR-13,17–19,43 | Run immutable, variance per UOM, investigation case |
| UC-13 | Menelusuri Riwayat Selisih Stok | W/M | FR-20,43 | Histori run/line/case, source dan cutoff |
| UC-14 | Melihat Metrik Persediaan | W/M | FR-22 | Empat metrik inventory dan coverage |
| UC-15 | Menelusuri Audit Proses | W baseline; P/M/R scoped dan admin M sesuai izin | FR-21,24 | Audit append-only, filter dan trace |
| UC-16 | Memvalidasi Data Impor | W/P, internal | FR-09–12,16–19; digunakan UC-01/02/03/09/10/17 | Validasi/preview/commit, tidak menu mandiri |
| **UC-17** | **Mengoreksi Data Berversi** | W/P pengaju; M verifier | FR-31,32,21 | Request, before/after, evidence, approve/reject, new version/recompute |
| **UC-18** | **Mencatat Barang Rusak** | W; P menerima notifikasi | FR-33,45 | Laporan rusak, qty, bukti, karantina; belum verifikasi pelaksanaan |
| **UC-19** | **Menindaklanjuti Kasus Supplier** | P; W/M verifikasi domain | FR-35,36 | Queue, PIC, target, komunikasi eksternal, resolusi |
| **UC-20** | **Memutuskan Disposisi Barang Bermasalah** | P; W pelaksana fisik | FR-37 | Retur, simpan terpisah, penggantian atau penambahan |
| **UC-21** | **Memantau Retur Barang** | P; W bukti/verifikasi fisik | FR-38 | Referensi ERP, qty, perubahan status, bukti |
| **UC-22** | **Menugaskan Rekomendasi Tindak Lanjut** | M pemberi tugas/verifier; P penerima | FR-39,40 | Temuan, PIC, target, resolusi, verifikasi |
| **UC-23** | **Mengelola Konfigurasi KPI Supplier** | M pengusul dan M berbeda penyetuju | FR-41,42,44 | Bobot/target/kategori versioned, approval audit |
| **UC-24** | **Memverifikasi Barang Rusak** | W; P melihat hasil | FR-34,37,38 | Verifikasi realisasi keputusan, bukti, qty, tutup/kembalikan |

W=Warehouse, P=Purchasing, M=Management, R=Production. FR-23 (login), FR-24 (authorization), FR-47 (dashboard), FR-48 (laporan), FR-49 (notifikasi) lintas UC. FR-46 (barang keluar referensi) pendukung UC-09/14. FR-29/30 alat lokal sanitasi/mapping, bukan route pengguna. Prioritas UC tambahan 17–24 Must Have target; FR-46/48 Should Have sesuai baseline proposal, FR-50 Could Have bersyarat. UC-16 dipanggil internal pada workflow impor/validasi revisi, bukan menu atau public action tersendiri.

**Perbaiki traceability dokumen:** UC-17 domain Purchasing terkait UC-01/02 juga, bukan hanya UC-03/09/10/12; koreksi COMMITTED adalah workflow tambahan, bukan setiap impor wajib koreksi. UC-20 langkah verifikasi di UC-24, bukan UC-18; UC-21 fisik merujuk UC-24 untuk barang rusak terkait, tanpa duplicate verification. Update FR-33→UC-18 dan FR-34→UC-24, Tabel iterasi, role matrix, use case/activity/sequence, acceptance tests. Tidak menggambar ERD/class final sebelum schema migration final. Dashboard, filter/header, administrasi izin dan supporting workflow ditautkan pada FR/acceptance; jangan mengarang nomor FR-51 dst sebagai resmi. Jika dibutuhkan FR baru untuk provisioning, catat usulan change requirement dan tunggu harmonisasi dokumen.

## 4. FR/NFR/BR acuan yang tidak boleh hilang

### Functional requirements

| FR | Lingkup |
|---|---|
| 01–04 | Expected, commitment, receipt, exception final |
| 05–08 | Referensi WO, notifikasi, histori inbound, metrik supplier |
| 09–12 | Reader XLS mitra/CSV/XLSX (format yang terverifikasi), validasi, preview+commit, hash/file/sheet/row lineage/adaptor |
| 13–20 | UOM, count, evidence, nol/kosong, unique pair, effective time, variance, riwayat |
| 21–24 | Audit, metrik persediaan, login dan akses server-scoped |
| 25–28 | Master barang, QTY AKHIR snapshot, movement kartu stok, referensi WO dari file yang sah |
| 29–30 | Sanitasi identitas lokal & pemetaan supplier dry-run aman; tool internal, tidak mengubah sumber |
| 31–32 | Revisi missing data berversi dan approval M; recompute dependent results |
| 33–34 | Pencatatan barang rusak UC-18 dan verifikasi realisasi UC-24 |
| 35–38 | Queue supplier, komunikasi+bukti, disposisi, retur |
| 39–40 | Rekomendasi/tugas dan verifikasi oleh M |
| 41–42 | Konfigurasi KPI versioned, approval Management berbeda akun |
| 43–44 | Kasus selisih stok dan scorecard supplier weighted |
| 45–46 | Inspeksi penerimaan dan referensi barang keluar; tidak ada mutasi ERP resmi |
| 47–50 | Dashboard per role (Must Have target), laporan M, notifikasi scoped (Must Have target), koordinasi Production usulan |

### Minimum NFR coverage (backend + frontend gates)

| NFR | Acceptance yang wajib ditelusuri |
|---|---|
| 01 | Setiap 24 UC/FR yang berlaku punya expected, actual, coverage |
| 02–03 | Invalid tidak menjadi final; hasil rekonsiliasi deterministik untuk data/rule sama |
| 04 | Ukur durasi/volume pada gate, target resmi belum tersedia; jangan karang threshold |
| 05–06 | Tidak duplikasi entry transaksi; validation message field/row jelas |
| 07–08,15 | Auth/session/security, deny by default, object+warehouse+mode pada final query; negative paths |
| 09–10 | Adaptor terpisah, contract format actual atau template agreed; ACTUAL blocked jika belum tersedia |
| 11–14 | Lineage, immutable raw, traceable run dan audit |
| 16 | KPI config versioning, null vs 0, historical version, approval |
| 17 | Mutasi, audit, idempotency atomic; parallel/replay teruji |
| 18 | Event/delivery setelah commit, dedup/retry, recipient scoped, read state != case |
| 19 | Last updated/manual refresh; ukur latency internal, tidak klaim real-time |
| 20 | Label bisnis, judul/header tabel deskriptif, kode teknis/denominator/source di detail/tooltip |

BR-01–14 dikunci: Erasoft transaction ownership, capability/format belum verified, no duplicate input, supplier commitment sumber sah, stock opname/cutoff/UOM, movement timing, WO data conditional, causal attribution tidak otomatis, KPI tambahan conditional, ACTUAL blocked, no ERP writeback, no realtime claim. Untuk indikator/performance/UAT yang bergantung sumber mitra, bedakan scope UJI and ACTUAL.

## 5. Target RBAC (empat role, satu fungsi admin bersyarat)

Matriks ini menentukan **aksi**, bukan akses penuh ke semua tabel/raw file. R=read scoped, I=impor/validate/commit, C=create, U=update workflow/version, V=verify/approve, E=export. M(admin) adalah permission subset dari role Management, **bukan role kelima**.

| Domain/aksi | Warehouse | Purchasing | Management | Production |
|---|---|---|---|---|
| Dashboard | R stok/receipt | R supplier/inbound | R ringkasan tiga role sesuai scope | R referensi WO (conditional) |
| EXPECTED/COMMITMENT | R related | I/R | R agregat/izin UC-17 | R minimum melalui WO jika disahkan |
| RECEIVING/inspection | I/C/R | R related | R agregat/izin UC-17 | R minimum through WO |
| Inbound exception/history | R, evidence/action W | R/C/U case P | R monitoring | Not accessible except WO reference linked |
| Master/stock/count/movement/WO import | I/R sesuai FR-25–28 | R WO reference | R terbatas | R WO reference only |
| Reconciliation/investigation/evidence | C/R/U, V by authorized verifier | — (case disclosure only if necessary) | R scoped & monitoring | — |
| UC-17 missing data correction | C/R/U request domain W; cancel pending sendiri | C/R/U request domain P; cancel pending sendiri | R/V approve/reject with explicit permission; no direct edit | — |
| UC-18 report damage | C/R/U before disposition per rule | R related | R summary | — |
| UC-19 supplier case | R, submit physical evidence/verify if applicable | C/R/U communicate, resolve | R/V evaluation or nonphysical resolution with permission | — (minimal status WO if relevant) |
| UC-20 dispo | R/execute physical | C/R/U decide based on confirmation | R monitoring | — |
| UC-21 return | R/verify physical linked | C/R/U status/reference/qty | R summary | — |
| UC-22 recommendation | R task relevant if approved; no M authority | R/U respond & submit evidence | C/R/V verify resolution | Only WO-related permitted coordination |
| UC-23 KPI config | — | R effective summary | C/R/V via separate authorized accounts | — |
| UC-24 physical verification | V/R physical execution, evidence & decision | R outcome | R summary | — |
| UC-08/14 KPI | R inventory | R supplier | R both | R WO limited, not supplier scores |
| Reports | R own domains where allowed | R own domains where allowed | C/R/E scoped reports | — |
| Notifications | R + mark own | R + mark own | R + mark own (admin event only when authorized) | R + mark own linked WO |
| Audit | R scoped domain | R scoped domain | R operational scoped, E permitted; admin audit only M(admin) | R own/WO scoped |
| Accounts/role/warehouse | — | — | M(admin) C/R/U; policy and scope only | — |

### Authorization rules

- Define explicit capabilities, e.g. `revision.request.warehouse`, `revision.request.purchasing`, `revision.approve`, `damage.report`, `damage.verify`, `supplier.disposition.decide`, `kpi.config.propose`, `kpi.config.approve`, `account.manage`, `scope.manage`, `admin.audit.read`. Names are illustrative; reuse repo enum/policy. Role **AND permission AND object/warehouse/mode scope** on server every request.
- Management verifier UC-17 can only read necessary before/after/source evidence in scope and approve/reject. Button permission does not authorize arbitrary UPDATE; server applies approved revision atomically after reread. Management cannot direct-edit raw inbound, counts, stock, receipts, or historical runs.
- UC-23 maker/checker: same role, distinct accounts. UC-17 maker W/P and M checker, ensure user IDs different (including changed role/session). UC-24 Warehouse physical verification by authorized actor, only after decision & performance; apply separation where SOP requires; no self-verification of one's own submitted resolution when disallowed. UC-22 M verifies Purchasing's resolution; cannot verify its own submitted resolution; align proposal separation policy (if issuer also prohibited, second authorized M).
- M(admin) not all M. Setup first authorized M through controlled bootstrap/migration/configured provisioning specified by repo, no public registration, hardcoded default credential, public escalation, or automatic authorization of existing M. Do not let staff self-elevate, expand own scope, disable last authorized admin unintentionally, or assign roles/scope beyond authority. Explicit grant/revoke under authority with audit; revoke affected sessions and stream/caches. No sensitive plaintext passwords in storage/log/API.
- Scope guard before final query/filter/pagination/aggregation/export/download, on action and replay; test negative cross-role, cross-warehouse, cross-mode, unauthorized target relationships, stale or revoked session. UI visibility alone is not security.
- Supplier is external party; no supplier portal/account, no messaging integration automatically. Production access only authorized reference WO and optional request for information; no create/modify supplier/stock.

## 6. Business rules dan model domain

### 6.1. Engineering invariants (preserve repository)

- One business rule / one implementation. Reuse domain/rules or equivalent from validator, writer, engine, routes, metrics. Do not create duplicate logic in UI or parallel SQL. DB constraints are safety net.
- Mutations + audit successful + idempotency result + durable event (outbox where relevant) in single PostgreSQL transaction. Failure rolls back; failed audit separate only if truthful. Replay re-authorized and same actor/action/key/scope/payload. Different payload/scope → conflict. Lock relevant business reference, stable lock order, reread eligible state/version and authorization; stale conflict, no blind overwrite.
- UTC storage, Asia/Jakarta business dates through one utility; [start inclusive, end exclusive); preserve microseconds for cursor/event order; effective_at vs occurred_at vs imported/committed timestamps distinct. No timezone conversion via naive slicing, no mixing snapshot period with order date.
- Decimal exact for quantities, rates, variance and score; no floating-point drift or cross-UOM sums. Missing/not-counted/non-comparable/out-of-population not zero. Stored/effective versions deterministic; historical runs/configs append-only and identifiable.
- Reuse schema and migrations; additive/non-destructive migration and upgrade path with backfill only on eligible historical data. Never edit already applied migrations, reset data or assume old migration status. Document rollback/forward-repair. Migration execution deferred to gate 09.
- Maintain UJI/ACTUAL isolation everywhere. Actual source/format/SOP approvals unresolved, never synthesize ACTUAL. Raw and source lineage protected; sample fixture UJI only. No secret in docs or logs.
- Safe errors use existing code envelope (401, 403/404, 409 stale/duplicate, 400/422 invalid, 503 etc. as actual contract). Return field/row/reference/detail and recovery action without leaking raw data. Preserve routes and clients through compatible additive changes.

### 6.2. Data sources and ownership

| Source / domain | SIRIS responsibility |
|---|---|
| EXPECTED | authorized reference, requested date/qty baseline, item/supplier/gudang/UOM |
| COMMITMENT | event INITIAL/CHANGE, old/new promise, effective as-of and event time; no overwrite janji awal |
| RECEIVING | receipts partial/final, source official transaction; qty actual, separate inspection and condition evidence |
| STOCK | QTY AKHIR snapshot from authorized saldo; effective time, scope; never derive official saldo from arbitrary movement |
| COUNT | actual counted qty, explicit not-counted/zero/missing, cutoff, source |
| Master/movement/WO | daftar barang.xls, kartu mutasi.xls, kartu stok.xls, wo.xls only per FR and validated contract; distinguish reference master, movements, and realisasi WO; preserve legacy fixture pipeline; no invented format |
| Evidence PDF/JPG/PNG | private object, checksum/signature/type/size/target link; no OCR, only READY downloadable |
| Case, correction, disposition, return reference, recommendation, evaluation | SIRIS operational workflow; raw ERP transactions untouched |
| KPI policy | Management maker/checker, versioned and effective period; no arbitrary weights or target |
| Identity | SIRIS or approved identity mechanism; Management administrative permission; no public register |

All actual file formats must be based on verified source or agreed template. FR-09 asks XLS, CSV, XLSX; if repo only supports JSON UJI, preserve working fixtures, implement adapters according to validated contracts and show unsupported format honestly; do not pretend actual exports supported where there is no verified header/metadata. FR-29/30 local sanitization dry-run never exposes sensitive raw content or creates ACTUAL fake.

### 6.3. Import and correction UC-16/17

| Stage/state | Required behavior |
|---|---|
| STAGED | Store raw hash/file/sheet/physical row, normalization/adaptor version; validate layout/types/key/UOM/date/qty/relations/duplicates |
| VALIDATED/PREVIEW | Error/warning/formatted values, fingerprint preview and warning set; stale if revision/dependency/scope changes |
| COMMITTED | Reread under lock, authorized commit exactly once, persist batch/domain/lineage/audit/idempotency/event atomically |
| INVALID/CANCELLED/STALE | No writes to domain, explain actionable correction; do not auto commit partially |
| COMMITTED correction — DRAFT/SUBMITTED | Request immutable target ID/version, before/after, reason, evidence, scope, submitter, timestamps; W/P only own domain; no mutate raw |
| APPROVED/REJECTED/CANCELLED | M authorized distinct user verifies with decision reason/evidence. Reject/cancel retain old version; race conflict. Requester can cancel before review per policy |
| Revision apply | Approve revalidate, compare expected version; create new authorized effective version and lineage supersession, audit + idempotency + event atomic. Recompute dependency via reliable job if necessary, status pending/failed/ready; invalidate stale previews; historical outputs remain |

Only COMMITTED data with a supported missing/incorrect field eligible for authorized revision may use UC-17. Mandatory invalid fields may have blocked commit; fix staged file and revalidate instead. Corrections of official ERP record must be backed by verified authoritative evidence/reimport where applicable; no fabricated data or bypass final receipt rule. For immutable requested date, FINAL receipt, cutoff, warehouse, UOM etc., preserve locked rule: reject or use formal approved revision semantics; don't rewrite historical facts. Do not treat missing as zero. Dependency recompute should be deterministic and idempotent; no old run overwrite; UI clearly shows pending or stale until resolved.

### 6.4. Inbound and warehouse reconciliation

- EXCEPTION: requested date + initial/effective promise + actual/final per existing rule. OPEN overdue is separate warning/backlog, not final delay/mismatch and out of final eligible metric denominator. PARTIAL receipts exact quantities; FINAL only with eligible final marker; SHORT/OVER/MATCHED; correction after FINAL only legal rules. Source provenance, no unstable reordering, duplicate commit and replay prevented.
- History search by item code/name, PO/inbound ref, supplier, order/requested/commitment/receipt date range (distinct fields), status, user where allowed, authorized warehouse, mode, source batch. Do not infer order date from receipt/snapshot; if field unavailable send null and show reason. Stable cursor (tie-breaker), sort scopes, export same authorized predicate.
- STOCK vs COUNT unique material/gudang/UOM and lot when both valid + same effective cutoff; if UOM mismatch mark non-comparable, don't silently convert; detect duplicates and mismatched cutoff. Distinguish system balance vs available stock if source defines it. Coverage includes only eligible denominator; count-only/stock-only and non-counted tracked separately. Variance physical - system exact; positive/negative + per-UOM abs total and net only within same UOM. Pair fingerprint + source revisions; stale recompute. Persist run/runs versioned; original results preserved, linking later run as evidence.
- Evidence due to source/line/run/case with scope and identity. Asynchronous upload processing, idempotent lease/worker retry if existing architecture supports; only READY and scoped download, no public storage URL. Audit upload, failure, download/access events where required.
- FR-43 investigate discrepancy: case per run/line/business issue with dedup, actor/PIC, reason, source/bukti, target if agreed, resolution proposal, authorized verification and history. Cause is unknown until actual evidence. Close does not automatically alter stock or KPI. Correct source via UC-17 or data provider; new run is separately stored.

### 6.5. UC-18/19/20/21/22/24 workflow detail

| UC | Suggested state transition (adapt existing enums) | Actor and invariant |
|---|---|---|
| 18 | DILAPORKAN → KARANTINA (if designated) → MENUNGGU_KEPUTUSAN | W records reception/material/UOM/qty damaged/condition/reason/evidence, optional quarantine; P notified; no final verification |
| 19 | TERBUKA → DALAM_PROSES → MENUNGGU_SUPPLIER/RESOLUSI_DIAJUKAN → MENUNGGU_VERIFIKASI → SELESAI / DIKEMBALIKAN | P owns communication/task, unique open case per source+issue+scope; W verifies physical remedy; M verifies evaluation/nonphysical resolution if authorized; closure requires evidence |
| 20 | MENUNGGU_KEPUTUSAN → KEPUTUSAN_TERSIMPAN → MENUNGGU_PELAKSANAAN | P decides based on supplier confirmation, target, quantity, reason and evidence; options RETURN, SEPARATE_STORAGE, REPLACEMENT/ADDITION; change before execution as new version; W notified |
| 21 | DISETUJUI → DIKIRIM → DIKONFIRMASI → MENUNGGU_VERIFIKASI/TERVERIFIKASI → SELESAI | P records ERP transaction ref/status/qty/bukti, W verifies physical; when related to damaged case use UC-24 linked evidence, prevent duplicate closure |
| 22 | TERBUKA → DALAM_PROSES → RESOLUSI_DIAJUKAN → MENUNGGU_VERIFIKASI → SELESAI / DIKEMBALIKAN | M assigns P with source KPI/exception, instructions, target; P submits evidence; M authorized reviews; resolution does not auto change KPI |
| 24 | MENUNGGU_PELAKSANAAN → MENUNGGU_VERIFIKASI → TERVERIFIKASI/SELESAI or DIKEMBALIKAN | W verifies physical execution and condition, actual qty, linked evidence, decision version & ref. No new damage report. P/M receive outcome scoped |

Quantity rule: expected 100 KG, received 80 KG, damaged 5 KG → shortage 20 KG (expected−received), received-good 75 KG, damaged subset of received 80 KG. Validate nonnegative and damaged ≤ actual received, disjoint categories where appropriate, same UOM, actual eligible quantity limits. No double count shortage as damage or replacement as shortage completion. Do not hardcode invalid general cap that fails overdelivery; follow actual domain rule for FINAL SHORT/OVER. Return/replacement/addition quantities allocated to their respective issue/lifecycle, not automatic inventory mutation. Store official ERP reference where relevant and evidence actual physical execution before close. Unapproved procedure unavailable rather than inventing a SOP. 

Separate cases and transitions from ERP state and notification read status. Idempotency, actor, source link, event time, before/after, reason and version on every mutation/decision. Deny nonsensical/invalid transitions (e.g., verify before disposition, return without decision/ref, close with incomplete evidence). Reopen only authorized with reason and audit; preserve history. For UC-22 recommendations tied to inventory monitoring, keep Management output with valid scope and ownership; if new task assignment to Warehouse beyond agreed target, record proposal first.

### 6.6. UC-23 configuration/KPI

| KPI | UI label and rule |
|---|---|
| OTD-R | Ketepatan terhadap tanggal kebutuhan/requested date, eligibility locked rule |
| OTD-C | Ketepatan terhadap janji efektif supplier, as-of/final semantics locked |
| QMR | Tingkat ketidaksesuaian jumlah (not defect rate), final eligible |
| S-FILL | Tingkat pemenuhan per supplier/material/UOM, no cross-unit sum |
| S-LEAD | Lead time from documented eligible event anchors |
| S-CHANGE | Perubahan komitmen eligible; distinct event, not import count |
| I-VAR | Selisih stok (physical−system), per material/UOM |
| I-EXACT | Kecocokan/akurasi sesuai locked formula, matched/valid jika disahkan |
| I-COVER | Cakupan data/count sesuai actual denominator (not accuracy) |
| I-REPEAT | Selisih berulang dengan cutoff eligibility, not repeated row/batch |
| Quality/defect | Only if valid inspection data + definition/denominator approved; quantity mismatch not quality |
| Scorecard | Effective approved policy, exact weighted total & category/rank, version + period, target and denominator |
| Additional conditional metrics | Stockout rate, return rate, backorder rate, days of supply, inventory cost, supplier availability: null/not available if prerequisite missing |

Every metric DTO: ID/code, user-friendly label, value nullable, unit, numerator/denominator/population, eligibility/exclusion counts/reasons, grouping/period/gudang/mode, rule version, source/as-of/freshness, missing reason, drilldown reference. Don't treat NULL as 0 or missing quality as automatic reweighting. If a component required by scorecard missing or there is no approved policy, score/rank unavailable, not 0. Weights sum 100% using precise decimal; valid target/ranges/categories, effective periods non-overlapping per scope, maker/checker distinct M account, historical calculations reflect correct policy version. Example 50/30/20 and target 85 in mockups are **not** official and must not be seeded in ACTUAL/approved config. UJI fixture policy may explicitly be illustrative and verified at gate.

### 6.7. Event, notification, freshness and history

Use existing transactional outbox or equivalent versioned architecture. In same transaction as mutation/audit/idempotency, write durable event referencing only necessary IDs; delivery occurs after commit. Worker idempotent per event+recipient, retry/backoff/lease/dead-letter or equivalent with truthful status, preserve event order where required; scope recipients at delivery and again read/open. No public raw data in payload. Event duplicate cannot duplicate cases. Offline client manual refresh; if polling choose controlled interval and state as polling; do not add SSE/WebSocket solely to claim realtime. Display last business source time and last refresh time, stale/unavailable, manual refresh. BR-14/NFR-19: no realtime wording before measurement. File import cadence is distinct from internal event propagation.

| Source event | Scope recipient | Business action |
|---|---|---|
| Expected/commitment committed | W relevant; R only valid linked WO | Status reference/janji update |
| Receipt final exception / damage reported | P owning supplier/inbound; W own; M aggregate as authorized | P follow-up, disclosure of minimum relevant details |
| Reconciliation saved/discrepancy | W owning case; M scoped summary | Investigate & monitor |
| Correction submitted / decided | M verifier; W/P requester and impacted authorized role | Review or see decision/recompute status |
| Disposition decided | W scoped; P initiator | Execute and verify physically |
| Damage/return physically verified | P/W; M scope relevant | Status/review |
| Recommendation assigned / resolved | P assigned; M issuer/verifier | Action queue and review |
| WO coordination request | P/W authorized linked WO and R requester | Information response only, conditional |
| Account/scope grant revoked | authorized M(admin), affected user session invalidated | Security event, no business data disclosure |

All four role receive notifications **relevant to role and scope, not broadcast to all accounts**. Read/mark own/authorized target; read status never closes case. Audit process filters period WIB, actor, action, reference/ID, batch, result, correlation, scope; safe projection. Filter source date not guessed. 

## 7. Menu final dan output per role

Gunakan kerangka desain original SIRIS, bukan replika Erasoft. Judul/header tabel menjelaskan data dan tujuan; kode I-VAR, OTD dll di tooltip/detail, bukan label menu utama. Grafik analitik **hanya Dashboard**. Halaman lain tabel, detail, filter, input, aksi, timeline/bukti, empty/error/loading/permission/stale states. Route actual dipertahankan/alias bila perlu, jangan hardcode ilustrasi.

| Role | Menu utama | Submenu/aksi target |
|---|---|---|
| Warehouse | Dashboard | Jumlah jenis barang, masuk/keluar bila valid, stok rendah/habis jika threshold/data sah, selisih & coverage, grafik, prioritas, shortcuts + alur bawah |
| Warehouse | Daftar Barang | Kode/SKU, saldo, lokasi bila sumber, material/UOM/status, detail histori |
| Warehouse | Barang Masuk | UC-03 impor, inspeksi, UC-04 penyimpangan, UC-07 histori, detail PO dan supplier, filters |
| Warehouse | Barang Keluar | Referensi pergerakan FR-27/46, source/qty/tujuan, tidak duplicate ERP input |
| Warehouse | Rekonsiliasi Stok | STOCK, COUNT, preview/save, kasus selisih, bukti, verifikasi, histori run dan akurasi |
| Warehouse | Barang Rusak | UC-18 report/karantina, keputusan dari P, UC-24 physical verification |
| Warehouse | Koreksi Data | UC-17 issues/domain W, before/after, reason/evidence/submit/cancel, status decision M |
| Warehouse | Notifikasi; Riwayat Aktivitas | Role scope, filters, source, audit |
| Purchasing | Dashboard | KPI ketepatan/quantity, lead time, availability/quality conditional, defect type from valid data, kasus & shortcut |
| Purchasing | Monitoring Pengiriman | EXPECTED/COMMITMENT, exception, histori & detail, koreksi komitmen UC-17, WO reference UC-06 |
| Purchasing | Tindak Lanjut Supplier | UC-19 case/PIC/target, communication, evidence, resolution and verification outcome |
| Purchasing | Penanganan Barang Bermasalah | UC-20 options, decision version, follow-up and verification status |
| Purchasing | Retur Barang; Data Supplier | UC-21 return reference/status/evidence; master/contact sourced, permitted update only |
| Purchasing | Kinerja Supplier | UC-08 details, denominators, compare approved score |
| Purchasing | Notifikasi; Riwayat Aktivitas | Scoped workflow |
| Management | Dashboard | Ringkasan tiga role yang berizin, KPI persediaan/supplier, kasus tertunda, target per role bila data sah; risiko WO conditional dan grafik hanya dashboard |
| Management | Monitoring Persediaan; Monitoring Rekonsiliasi | UC-13/14 read-only/drilldown, case monitoring, source/cutoff, risk |
| Management | Evaluasi KPI Supplier; Supplier Performance Scorecard | UC-08/23 evaluation, version/target/denominator, peringkat valid |
| Management | Rekomendasi Tindak Lanjut | UC-22 buat/assign/verify; daftar hasil |
| Management | Verifikasi Koreksi Data | UC-17 antrian approval, before/after, source evidence, approve/reject, recompute status |
| Management | Laporan; Notifikasi; Riwayat Aktivitas | FR-48 report filter/preview/export, scoped audit |
| Management | Administrasi (sub-area hanya M berizin) | Pengguna create/enable/disable/reset, role/permission dan scope gudang, audit admin, konfigurasi KPI (separate approval UC-23) |
| Production | Beranda; Kebutuhan Material WO | Read-only UC-06 reference; no fake dashboard aggregates; only legitimate link material/inbound |
| Production | Notifikasi/koordinasi informasi | Conditional FR-50, scope linked WO; read-only on business source, request message only; own activity if permitted |

Note: proposal target base 9 menu W, P, M; expanded M approval/admin as grouped submenus (bisa di dalam Monitoring/evaluasi atau Administrasi sesuai usability); jangan mengejar jumlah menu jika grouping berubah. Production remains 1 domain function + role dashboard/notifications/conditional coordination, not new business UC not authorized. No separate Admin login/dashboard, no role selector self-escalation. After login, role & permissions derived from server. 

### UX required fields/header/filter

- Dashboard: title, period, warehouse scope, last source/refresh, KPI with context/trend if data complete, priority action with reference/PIC/status, meaningful chart units and labels, drilldown, shortcuts and workflow at bottom; hide/disable unsupported indicators with reason. Do not add fake numbers.
- Inbound table title “Riwayat Pesanan Masuk” header: Kode barang, nama material, referensi inbound/PO, supplier, Tanggal Pemesanan (if source), Tanggal Kebutuhan, Janji awal/efektif, Tanggal Penerimaan, jumlah rencana, diterima, selisih/UOM, status. Provide selectable ranges for each date field, period, item search, supplier,status,gudang authorized, pagination. Distinguish fields unavailable/not applicable; no derived order date.
- Inventory titles “Saldo Stok per Material”, “Hasil Hitung Fisik”, “Riwayat Rekonsiliasi”, “Selisih Stok per Material”; kode, satuan, lokasi if source, cutoff, stok sistem, fisik, variance, status, source. Filters cutoff, material, warehouse, UOM, case status; do not combine mixed UOM.
- Case/return/correction tables purpose and IDs, source/PIC/target/state, qty & UOM, reasons/version, action only when authorized; before/after, evidence and audit. Error/warning statuses plain language.
- KPI tables numerator/denominator, period, source, version, target if approved, unavailable reason; no code-only name. Report export same server filters, no raw data leak. 
- Auth/403/404/session expired/logout; no registration; admin create account only with scoped authorization. Responsive/accessibility keyboard, focus/contrast, status text not color only. 

## 8. Shared implementation outputs, status and gate

### Phase ledger (write after each phase)

| Field | Required |
|---|---|
| Input | Phase, branch/commit/diff identity, files and documents reviewed |
| Scope | UC/FR/NFR/BR and decision IDs, dependency |
| Changes | Actual paths, rationale, schema/migration/contract impact, no invented implementation |
| Invariants | Which domain rules, roles and scopes enforced |
| Data | UJI/ACTUAL, contract availability, source prerequisites |
| Test status | NOT RUN except Phase 09/15; list exact commands/results/revision only at gates |
| Blockers | Required vs conditional, explicit mitigation and ownership |
| Outcome | BASELINE_LOCKED / IMPLEMENTED_NOT_TESTED / BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED / BACKEND_PASSED / FRONTEND_IMPLEMENTATION_COMPLETE_NOT_TESTED / SYSTEM_PASSED / FAIL / BLOCKED |
| Next | Only authorized next phase, handoff, migration dependency and known gaps |

### Backend release gate

Backend PASSED requires all mandatory UJI backend criteria actually tested on final revision: tests compile/run, unit/integration PostgreSQL and actual API, schema fresh & upgrade/re-run/rollback strategy, concurrency/idempotency, RBAC including admin permission and separation, negative paths, all 24 UC backend logic (UC-16 internally, UC dashboard etc via services), FR/NFR, evidence, event dedup, KPI oracle, API contracts, health/build/lint/typecheck applicable. No mandatory skipped/blocked/fail. If required stakeholder evidence unavailable, state BLOCKED for that claim, distinct from scope UJI agreed. Phase 09 can note ACTUAL unavailable without pretending production ready, but cannot silently declare essential UJI requirements optional. Follow actual repo tooling; do not invent result counts or skip suites to pass.

### Frontend gate

Frontend may begin only on BACKEND_PASSED revision with frozen API schema. Complete all four role UI and allowed admin sub-area, test only Phase 15, real API and DB UJI, full backend regression at final revision. Any backend fix -> re-open Phase 09 and re-establish backend pass. Stakeholder UAT, fit-gap, source ACTUAL, SOP approval, quantitative latency/performance and release are separate.

---

# BAGIAN B — PROMPT SIAP SALIN PER PHASE

> Salin satu prompt di bawah, jangan seluruh dokumen sebagai satu task. Setiap prompt wajib membaca Bagian A dalam file ini dan ledger phase sebelumnya. Semua status sebelum gate tidak boleh PASSED.

## Phase 00 — Audit statis dan baseline lock

```text
ROLE: Principal Business Analyst + Backend Architect.
TARGET: Audit repository SIRIS yang aktual dan lock baseline implementasi target 24 UC, FR-01–50, NFR-01–20, BR-01–14. Baca SIRIS_Improvement_Backend_First_Phase_Prompts.md Bagian A versi 2.0, proposal revisi terbaru, breakdown, diagram 24 UC, notulensi evaluasi, AGENTS.md dan README. Jangan mengikuti scope lama 16/23 UC atau atlas role kelima.

ATURAN MUTLAK — NO TEST: analisis statis saja. Jangan menjalankan test apa pun, membuat/mengubah test suite, build, lint, typecheck, migration execution, seed, server, browser, curl/API smoke, benchmark atau test DB. Boleh baca kode, existing tests, skema, config, git status/log/diff. Jangan mengubah source bisnis di fase ini, jangan commit/push/merge/reset/deploy tanpa otorisasi.

KERJAKAN:
1. Identifikasi branch aktif, HEAD, working tree, struktur repo, workspaces, stack, actual domain rules, routes, services, repos, migrations, contracts, auth/access matrix, frontend route, tests yang telah ada (baca saja), dokumentasi QA lama. Baseline historis development c604941 hanya referensi, verifikasi HEAD sekarang.
2. Petakan UC-01 sampai UC-24 satu per satu: FR resmi, actor, route/file/schema actual, state/invariant existing, output, gap, dependensi, target implementation & acceptance criteria. UC-16 internal, 17–24 tambahan. Jangan renumber UC/FR. FR-47 dashboard, FR-49 notifikasi target Must Have sesuai feedback; FR-46/48 supporting; FR-50 conditional. Catat perubahan prioritas yang masih perlu sinkronisasi proposal.
3. Lock empat role: W/P/M/R. Tidak ada role Superadmin/Admin. Management administrative permissions terpisah dari hak operasional. UC-17 pengaju W/P sesuai domain, reviewer M distinct user; UC-18 report, UC-24 physical verification W setelah P decision. UC-23 maker/checker dua akun M. Supplier external. Production UC-06/coordination read-only conditional. Audit konflik matrix/dokumen lama; model permissions dan scope target, bukan broad grants.
4. Audit dependency per area: five existing imports, XLS/CSV/XLSX source contracts if verified, master/movement/WO, raw lineage, cutoff/UTC/WIB, exact decimals/UOM, commitments/receipts final, missing vs zero, evidence, state/idempotency/transaction, existing KPIs/oracles, case/disposition/return, correction and recomputation, notifications, admin and dashboards/history/report filters. Jangan menganggap fixture UJI = actual file mitra.
5. Tandai bagian “SUDAH ADA / PARSIAL / BELUM / BLOCKED DATA”; bedakan file-based ERP complementary vs actual ERP capability. Tabel 4.1/4.2, UAT, ACTUAL, quality/WO/extra KPIs, official source dan SOP yang belum terbukti -> decision register. Jangan mengarang.
6. Buat migration compatibility plan (no edits to applied migrations), API/RBAC plan, dependency DAG phase 01–08, draft backend gate matrix (test SPEC dokumenter hanya), planned frontend menu/route mapping. Tentukan acceptance scope UJI yang wajib vs conditional; jangan menurunkan requirement untuk mencapai pass.
7. Handoff rekomendasi pengerjaan yang incremental; daftar source/field required, decision confirmed/proposed/blocked, readiness gate. Jika data stakeholder kurang, blok claim ACTUAL dan fitur conditional; bila requirement UJI wajib tidak bisa dibangun, status BLOCKED dan jelaskan.

OUTPUT: BASELINE_LOCK.md, TRACEABILITY_24_UC.md, RBAC_DECISION_MATRIX.md, DECISION_REGISTER.md, MIGRATION_CONTRACT_PLAN.md, BACKEND_GATE_TEST_MATRIX.md (spesifikasi saja), PHASE_LEDGER.md. Status BASELINE_LOCKED atau BLOCKED. Stop setelah phase 00.
```

## Phase 01 — Fondasi backend, schema, kontrak, auth dan RBAC

```text
ROLE: Senior Backend Engineer + Database Architect.
TARGET: Implementasikan fondasi backend/DB/shared contracts berdasarkan Bagian A v2.0 dan Phase 00. Baca AGENTS.md dan audit ledger. Kerjakan saja phase 01; frontend dibekukan.

NO TEST POLICY: jangan lakukan testing apa pun, build/lint/typecheck, menjalankan server, migrasi/seed/rollback, curl, browser/smoke/E2E atau test DB; jangan membuat/mengubah suite test. Static inspection only. Status IMPLEMENTED_NOT_TESTED. Gate pertama hanya Phase 09.

KERJAKAN:
1. Inventory existing schema/auth/domain contracts. Reuse existing implementations, bukan duplicate new model. Buat migration incremental dan non-destructive untuk gap yang terbukti (actor permission/assignment, immutable revision/target, case/evidence/actions, disposition/return/verification, evaluation config, notification/outbox jika diperlukan); FK, uniqueness, scope indexes, version, timestamps, deterministic ordering, recovery/rollback plan. Jangan apply migration.
2. Rules tunggal, transaction helper, actor/action/idempotency key plus scope/payload fingerprint, reauthorization on replay, stale/version conflict, stable lock order, mutation+audit+idempotency+outbox in same transaction. Preserve existing legacy replay where safe, audit failure truthful, exact decimal dan UTC+Asia/Jakarta helper, microseconds cursor.
3. Implement **empat role** only: Warehouse, Purchasing, Management, Production. Jangan menambah enum ADMIN/SUPERADMIN/SYSTEM_ADMIN. Jika role kelima telah diperkenalkan di branch lain, jangan delete user/data tanpa analisis/migration mapping; rancang perubahan role secara aman hanya dengan otorisasi. Tetapkan action permission Management admin khusus, bukan otomatis semua M. Deny by default; check on every request/object/warehouse/mode/final query/export/evidence/event; safe projections.
4. Provisioning Management authorized: list/create account, status enable/disable, assignment role/gudang/mode, secure reset/revocation, administrative audit. No public register, default pwd/plaintext/secret leakage/self-escalation. Controlled bootstrap of first authorized M; no auto-grant all existing Management. Protect last authorized admin, validate action permissions and scope; revoke impacted sessions/stream. Preserve working login and role navigation contracts. No direct management edits domain inbound/stock.
5. UC-17 permission request W/P domain, M approval/reject explicit, distinct actor IDs and scope. UC-18 report W vs UC-24 physical verify W separately. UC-23 M propose and different authorized M approve. UC-19 P resolves, W physical/M evaluation verifies; UC-22 M assigns/approves P output (separation as policy). Enforce per action, not just UI/role string. Supplier has no account. R only WO/conditional request.
6. Define shared contracts additive: permissions and action eligibility, correction revision, case states, approval/verification, event freshness, nullable values/denominator, errors, stable pagination/cursor. Do not duplicate official routes unnecessarily. Preserve backward compatibility and migration historical data.
7. Document schema mapping/logical ERD draft from actual files, policy action matrix, session/revocation behavior, log redaction, static migration dependency. Record blocked permissions/SOP; safe default deny. No frontend logic.

OUTPUT: foundation code + migration drafts + contracts + RBAC/admin account primitives + README/ledger Phase01, static acceptance checklist. Test NOT RUN. Stop after Phase01.
```

## Phase 02 — Implikasi data: impor, validasi, koreksi berversi UC-17

```text
ROLE: Backend Data Engineering Lead.
TARGET: Phase02 backend-only. Baca Bagian A, existing pipeline/rules, Phase00–01 ledger, AGENTS.md. Preserve 5 imports existing dan UC-16 internal; implementasi missing data revision UC-17 dengan Management verifier FR-31/32.

NO TEST POLICY: Tidak testing apa pun, build/lint/typecheck, server/API/curl, migration execution/seed, browser/smoke/E2E/test DB; jangan membuat/mengedit suite test. Test spec dokumenter boleh. Gate 09 only. Status IMPLEMENTED_NOT_TESTED.

KERJAKAN:
1. Reuse EXPECTED/COMMITMENT/RECEIVING/STOCK/COUNT pipeline stage → validate/preview → warning acknowledgement → confirm/commit → history/recovery/cancel. UC-16 tidak menu mandiri. Validasi & writer use same rule domain; validate layout/required/type/key/reference/gudang/mode/UOM/date/qty/duplicate/continuation/subtotal according adaptor. Source file hash, sheet physical index, source row, raw restricted, normalized, adapter version, source ownership. Supported verified XLS/CSV/XLSX per FR-09, preserve JSON fixture UJI. Jika contract actual belum sah, don't fake supported layouts. FR25–30 local sanitization/source adapters in scope only; dry-run tools privacy-safe, not executed now.
2. Lock commit scope and reference; reread preview revision, dependency content, fingerprint, warning set, version; stale -> existing PREVIEW_STALE or equivalent. No partial invalid batch commit. Same actor+action+key+scope/payload replay returns same result, cross-scope/payload conflict; commit+domain+audit+idempotency+event one txn; rollback/recovery/cancel safe. Preserve existing approved logic and data.
3. Data quality read model: issues invalid/missing/not-counted/unmatched/UOM mismatch/warning; safe code, field, row/source, domain and action eligibility. Staged invalid data corrected by revised file/validation, not UC-17. COMMITTED eligible missing fields require UC-17. Don't commit invalid required fields or turn unknown into zero.
4. Implement UC-17: W requests correction of own RECEIVING/STOCK/COUNT domain; P requests EXPECTED/COMMITMENT own domain. Store target ID/version, before/after, reason, evidence, submitter and scope; preview validation -> DRAFT/SUBMITTED, cancel pending by authorized requester. Management with explicit revision approval permission reads necessary evidence and approves/rejects; no direct edit or approval by same user identity.
5. Approval transaction reauthorize scope and compare latest state/version, validate revised allowed fields and domain constraints, apply new immutable effective revision/supersession + evidence/audit/idempotency/event; rejected/cancelled unchanged. Invalid/stale/race -> structured conflict, no overwrite. Recompute dependent results with deterministic job/adapter (can integrate inbound & stock services in Phase03/04), mark pending/stale/failed/ready, preserve old historical output and original raw. ERP source must be backed by valid authorized evidence/reimport; don't bypass immutable requested/FINAL/cutoff rules, use formal correction semantics as existing.
6. Expose API/contract for issue list, correction list/detail/source, before/after/preview/submit/cancel/review/approve/reject/history and recompute state; filters scope/date/ref/domain/status/PIC; per-action permissions and reason. Don't return raw private fields or create generic edit endpoint. M admin permission alone does not imply business approval.
7. Document exact schema/API/lineage and dependencies to Phase03/04/06/07; acceptance checklist for verified/invalid/concurrent/replay/cross-role/mode cases. No frontend.

OUTPUT: import quality improvements, UC-17 backend, validation/commit safeguards, static traceability/ledger Phase02, recompute integration backlog explicit. IMPLEMENTED_NOT_TESTED. Stop.
```

## Phase 03 — Supplier inbound, penerimaan, exception, riwayat, WO reference

```text
ROLE: Senior Backend Domain Engineer (Inbound).
TARGET: Phase03 backend-only UC-01–04, UC-06–08, UC-17 related, FR-01–05/07/28/45. Baca Bagian A and previous ledgers; reuse actual repo source/contract.

NO TEST POLICY: jangan test, build, lint, typecheck, server, migration/seed, curl/API, browser, smoke/E2E/benchmark/test DB atau membuat/mengubah test suite. Static inspection only. Gate09. IMPLEMENTED_NOT_TESTED.

KERJAKAN:
1. Reference EXPECTED stable identity, requested date & qty, supplier/item/gudang/UOM/mode and order date if source explicitly supports; requested baseline immutable. Do not infer order date from requested date, import or receipt date. Preserve validation/lineage.
2. COMMITMENT INITIAL/CHANGE append-only with old/new, event & effective ordering and version; effective as-of per locked rules; no overwrite initial promise. Validate duplicate/out-of-order/unsupported change; approved UC-17 revision preserves historical actual event and correct recompute. No new PO ERP transaction.
3. RECEIVING partial/final using exact decimal per UOM, multiple receipt events, official/source refs, event time, final marker. OPEN accumulated and remaining; FINAL shortage/overage/matched according actual rules. Preserve corrections after FINAL policy (reject unsupported changes; formal revision only). Separate FR45 inspection actual qty, good/damaged quantities, evidence and timestamp from receipt event; validate damaged ≤ received; no duplicate warehouse transaction entry; return/rep/add not auto count.
4. Single exception engine: final delivery delay and quantity mismatch based on requested/commitment eligible definitions; OPEN overdue warning/backlog separate, not final KPI. Exception unique by source+issue+scope with deterministic data. Provide read models for W/P and M permitted aggregate, source links, eligible vs unavailable/exclusion reasons and case handoff; no automatic blame.
5. UC-07 inbound list/history/detail: event chronology planned/requested, initial & effective promises, actual receipt, final, exceptions, case, source hash/row/actor snapshot, revisions; filters item code/name, PO/ref, supplier, distinct order/requested/promise/receipt date ranges, status, scope/gudang/mode, pagination, lossless cursor. Unavailable fields null with reason, not fake. Use historical and current values clearly. Filter bounds WIB exclusive next day; verify predicate final query statically. 
6. FR-05/28 UC-06 WO reference: inspect source/adapter actual, import authorized material WO if supported, preserve WO/material provenance, P/R read only via exact valid link same scope, no MRP/automatic scheduling/production transactions. FR-50 optional request for information only (implement if confirmed scope, no domain mutations beyond message). If WO linkage/prerequisites missing, legitimate unavailable/empty, no forecast shortage fabricated. 
7. Integrate UC-17 dependency handler for approved revision impact on latest eligible inbound/exception/KPI, append versioned changes; no rewrite raw/history. Event interfaces after commit for Phase06, case handoff for Phase05. API DTO with dates deliberately named, quantities decimal strings, actions authorization, no leaked source docs.
8. Update source contract matrix/traceability, static state transitions, ledger Phase03. No frontend, no tests.

OUTPUT: inbound domain, inspection, exception list/details/history/filters, approved correction impact integration, WO reference scoped, contracts and traceability. IMPLEMENTED_NOT_TESTED. Stop.
```

## Phase 04 — Persediaan, rekonsiliasi, bukti, investigasi selisih

```text
ROLE: Backend Inventory & Reconciliation Lead.
TARGET: Phase04 UC-09–14, UC-17 related, FR-13–20/25–27/43/46. Baca Bagian A and Phase00–03; preserve working stock/count/reconciliation/evidence logic.

NO TEST POLICY: dilarang testing apa pun, build/lint/typecheck, migrations/seed, run server/API/curl, browser, benchmark/smoke/E2E/test DB dan edit test suites. Static only. Gate09. IMPLEMENTED_NOT_TESTED.

KERJAKAN:
1. Reuse STOCK/COUNT imports, authorized master barang/list, movement kartu stok, QTY AKHIR snapshot. FR25–27 mapping only verified layouts; distinguish metadata satuan besar/kecil/ISI vs actual quantities (no invent conversion). FR46 referensi barang keluar, use source existing, no duplicate official ERP entry or mutation. Master location/minimum/available stock only if data/source present.
2. Pair stocks and counts based on material/gudang/UOM and lot if both supported, same effective cutoff/mode, unique keys; distinguish counted actual 0 from null/not-counted/missing/out-of-scope, stock-only/count-only, valid UOM mismatch non-comparable. Reject cutoff incompatibility, stale revision and duplicate pair; no infer adjustment for events between cutoffs without verified SOP. Rules single source; exact decimal; separate total by UOM; net vs absolute distinct.
3. UC-12 preview → pair fingerprint (source batch IDs/revisions/eligibility/rule scope/cutoff) → save under lock/re-read reauthorize → immutable run/line source lineage with proper state/audit/idempotency. PAIR_STALE re-preview; source evidence tied to correct stock/count batch/line/cutoff, nonvalid has no variance. Recompute approved UC-17 revision using new version/run or versioned effective read model; old run unchanged, mark stale/pending where needed. 
4. UC-11 evidence PDF/JPG/PNG: validate allowed signature/type/size and target; private storage, durable processing/READY/FAILED state, checksum/file metadata, authorization scope at upload/view/download, no OCR/public link; idempotency, lease/retry compatible with existing worker, audit. Preserve existing lineage to STOCK/COUNT/WO/receipt where supported; no resource leak.
5. FR43 discrepancy case: derive/open only discrepancy valid from saved run/line, unique issue+source+scope, PIC, priority/target if configured, investigate with reason/evidence, propose resolution, verify via authorized separate reviewer where policy requires, reopen/return only with reason. Causal attribution not inferred from discrepancy. If correction needed use UC-17; new run verifiable and linked; resolution doesn't mutate ERP.
6. UC-13 history/filter/detail by authorized warehouse/cutoff/period/run/material/status/UOM/actor if permitted, source/lineage, investigation/resolution and source versions. UC-14 data read models for accuracy (actual rule), coverage, repeated discrepancy, variance per comparable UOM, eligible latest-run as-of, excluded reasons; no fake N/A zero. 
7. Expose scoped read contracts for Warehouse stock list/detail/in/out refs, snapshot/count/evidence/reconciliation preview/save/report case/list/detail/history, and Management allowed read monitoring (no direct edit). Ensure repeated import/replay/reconciliation not duplicate and role gates use final queries.
8. Document actual schema, domain invariants and acceptance examples (UJI only, not executed), remaining unavailable source prerequisites. Ledger Phase04. Stop.

OUTPUT: inventory and movement sources, reconciliation, evidence and discrepancy case logic, history/metrics projections, UC-17 impact path, contracts. IMPLEMENTED_NOT_TESTED.
```

## Phase 05 — Workflow UC-18–22 & UC-24: supplier follow-up, disposisi, retur, verifikasi

```text
ROLE: Senior Backend Workflow Architect.
TARGET: Phase05 backend-only implement seluruh UC-18,19,20,21,22,24 (FR33–40/45) using repo and prior event/inbound/inventory contracts. Baca Bagian A v2.0; do not conflate UC-18 and UC-24 or create an actor fifth.

NO TEST POLICY: Dilarang testing/test suites, build/lint/typecheck, run migrations/seed, servers/API/curl/smoke/E2E/browser/DB runtime. Static code, migration drafts, acceptance documentation only. Gate09. IMPLEMENTED_NOT_TESTED.

KERJAKAN:
1. Implement reusable case/action/timeline state machines with source+issue+scope dedup, actor/PIC, target, evidence, decision version, optimistic version/state transitions, timestamps/audit. Do not duplicate existing case entities. Supplier case vs stock discrepancy vs damage vs recommendation linked but separate ownership/state; notification status never changes case state. Fixed roles from Bagian A.
2. UC-18 W reports damaged barang linked actual receipt/material/UOM/qty/condition/reason/evidence, quarantine status if authorized, P receives domain event. Validate damaged subset of received, shortage actual separate (e.g. ordered100 received80 damaged5 -> shortage20, good75). Handle overdelivery using existing domain eligibility; no invalid cap or double count. UC-18 ends documented/awaiting disposition, NOT verifies physical execution. Updates prior to decision per versioned policy.
3. UC-19 P sees scoped final exceptions, open/link unique case, assign PIC/target, logs supplier contact channel/time/content summary and evidence/response (outside web; no automated external sends). Propose resolution and evidence; verifier W for physical delivery/quantity, authorized M for evaluative/nonphysical resolution, no self-verify where prohibited. Transition to resolved or returned with reason; closure not automatic KPI correction. OPEN overdue info separate from final case unless authorized policy.
4. UC-20 P disposition decision with supplier confirmation/reason/bukti and qty allocation UOM. Options: RETURN; SEPARATE_STORAGE/karantina; REPLACEMENT or ADDITION allowed by confirm/SOP. State goes await execution, notify W; before execution changes versioned, after execution invalid unless formal authorized reversal. No auto ERP mutation or claim SOP approved if missing. Keep shortage issue distinct from damage.
5. UC-21 P return status + explicit official ERP return reference, qty, evidence/time, transitions approved/sent/confirmed/verified/completed; validate quantities and source case decision. W verifies physical with linked UC-24 when return relates damaged case; avoid duplicate closing or double count. No official ERP writeback/ref fabrication. 
6. UC-24 W separate endpoint/action and audit event for physical verification of UC-20 decision (or linked return UC-21). Require actual implementation of decision or performed state, decision version, evidence, qty and condition; accept or return with reason, update linked case/return atomically. Prevent verifying before decision/execution, stale decision, unauthorized user/warehouse, duplicate event. P sees scoped result, M monitoring. No second create damage report or authority to choose supplier disposition.
7. UC-22 M sees authorized evaluation findings with KPI/record source & period, assigns P task/PIC/target/instruction, P records evidence/resolution, M with verification permission returns/approves. Enforce distinct submitter/verifier and stricter issuer constraint if approved policy. Avoid self approval or fake supplier attribution. Support pending/overdue according actual target, no invented automatic SLA. Warehouse assignment from stock finding only if project policy explicitly approves; otherwise monitoring/recommendation, not expanded ownership.
8. Build read/write APIs and conditional action availability for case list/detail/assign/transition, damage report/physical verify, disposition, return, communication, recommendation and history; filter status/PIC/period/ref/warehouse, evidence safe projection. Mutations + audit + idempotency + durable event in one transaction; locks and revision re-read, failure rolls back. Integrate Phase02/03/04 source revision/evidence; document any pending dispatch for Phase06. 
9. Static traceability: UC-18 FR33 ↔ report, UC-24 FR34 ↔ physical verify, UC20 references UC24, UC21 links verification, 19/22 separation. Update state machine docs and Phase05 ledger, not frontend.

OUTPUT: complete backend state/domain workflows explicitly split 18/24, supplier communication, dispositions, returns, recommendation, scopes/permissions, linked evidence and histories. IMPLEMENTED_NOT_TESTED. Stop.
```

## Phase 06 — Integrasi empat role, event, notifikasi dan audit

```text
ROLE: Backend Integration & Reliability Engineer.
TARGET: Phase06 UC-05/15, FR-06/21/49, NFR-17/18/19. Baca Bagian A, event/state contracts from phase01–05. Complete cross-role event-driven data freshness without claiming realtime.

NO TEST POLICY: jangan jalankan test, build/lint/typecheck, server/API/curl, migration/seed, smoke/E2E/browser/DB runtime; jangan buat/edit test suite. Static inspection/code only. Gate09. IMPLEMENTED_NOT_TESTED.

KERJAKAN:
1. Reuse transactional outbox or equivalent. Domain successful mutation+audit+idempotency+durable event atomic; delivery worker consumes committed events only. Stable unique event ID/reference/version/scope, event type, timestamp UTC, minimal payload IDs; no raw data/password/evidence in notification. Failure rollback no event delivered.
2. Dispatcher: explicit event-to-recipient mapping Bagian A; four roles get relevant notifications, not broadcast-all: W/P inbound/damage/dispo/retur, M review corrections/metrics/case/recommendations, Production only linked WO/approved coordination, M with admin permission only admin events. Scope recipient at delivery and read/mark/open time, avoid disclosure when assignments change.
3. Durable retries/backoff/lease recovery/dedup per event+recipient, no duplicate case or notification on replay/concurrent worker, delivery attempt/log/dead letter truthful; release worker gracefully per stack; events order/version as needed. No unapproved external WA/email. If realtime infrastructure not needed, use manual refresh and controlled polling w/freshness; don't assert realtime even if push available.
4. Expose scoped notifications list/unread count/mark own read plus cursor, own references/target actions subject to authorization; read/unread independent case, status of delivery separate. Return freshness fields last source effective time and last data update, stale/pending/retry metadata and refresh contracts for dashboards/history.
5. UC-15 audit append-only all relevant mutations: import success/fail/cancel, correction before/after/approve, source/recon/evidence, damage/decision/physical verify/return, supplier case, KPI config/version/task, admin role/scope/session changes. Filters period WIB, actor, action/module, result, batch/referential/correlation ID, authorized warehouse/mode. Use final query scope before pagination/count/export, stable cursor, safe projections, audit no secrets. Admin logs are Management permission subset; no role fifth and no automatic raw transaction access.
6. Reconcile delivery and recompute statuses with Phase02–05; event reference availability and metadata; correct race/retry/drop/revoke statically. Ensure no background workers are started. Document latency measurement plan at gate only and manual refresh; BR14/NFR19 no realtime claim.
7. Update API/contract/event catalog, recipient matrix, reliability checklist and Phase06 ledger. No frontend.

OUTPUT: outbox/delivery lifecycle, scoped notification service, audit/read filters, role integration/freshness contracts, static event handoff. IMPLEMENTED_NOT_TESTED. Stop.
```

## Phase 07 — Analytics, scorecard UC-23, dashboard, filter dan laporan Management

```text
ROLE: Backend Analytics Engineer + Product Domain Lead.
TARGET: Phase07 UC-08/14/23 + FR08/22/41/42/44/47/48/50; use Bagian A and all prior contracts. All analysis reads through locked rules. Implement four-role dashboard and scoped reports, not frontend.

NO TEST POLICY: jangan testing, build, lint, typecheck, execute migration/seed, server/curl/API, browser/benchmark/smoke/E2E/test DB ataupun test suite editing. Gate09. Static only. IMPLEMENTED_NOT_TESTED.

KERJAKAN:
1. Use actual rule implementations for six supplier metrics OTD-R (requested), OTD-C (effective commitment), QMR, S-FILL grouped per material/UOM/supplier, S-LEAD, S-CHANGE. Preserve approved event anchors/final eligibility, overdue OPEN separated; no invented metric denominator, no quality from mismatch. Inventory I-VAR exact/signed/abs/net per UOM, I-EXACT, I-COVER, I-REPEAT per locked rules. Show eligibility/exclusion/source/period/same scope, denominator, version, null/unavailable. 
2. UC-23 Management config: proposal new immutable version definitions/weights/target/category/effective period; validate weight total exact, legal parameter values/ranges, nonoverlap/effective scope; two distinct authorized Management accounts maker/checker, reject self-approval and stale/concurrent transition, authorize scope. Approved effective version selection by period/as-of, historical version preserved, no direct overwrite. Admin permission alone no KPI approval. 
3. Scorecard FR44 weighted computation with exact decimal and stable rounding at presentation, version applicable to period, population/coverage and component values/contribution. If no approved policy or required data quality component absent, score/rank unavailable; no reweight or fake defaults. Rank only comparable suppliers; target/below-target triggers recommendation context from approved config; not automatic procurement/supplier fault. UJI fixture values illustrative and isolated, no actual 50/30/20/85 default.
4. Build scoped dashboard DTO per role: W master/snapshot/receipt/movement/stock status if real data available, count coverage, reconciliation/cases/priority; P inbound planned/actual, OPEN backlog vs final exception, KPI, supplier case/target; M summary of W/P/R according permissions, KPI, scorecards, inventory risk, cases/task and target from approved policy; R WO reference/conditional risk only if source valid. No admin role dashboard; M admin summary only if permitted. Data source freshness/period/as_of/denominator and drilldowns. Chart series only dashboard (backend supplies series with explicit units); don't sum across UOM, distinguish zero vs unavailable.
5. Conditional metrics stockout rate, return rate, backlog/backorder, stock days of supply, cost, supplier availability, quality, WO risk require signed source/definition/threshold. For missing data return null+reason/prerequisite, not fabricated result. Actual stockout definition confirm eligible SKU denominator; no invented minimum stock. 
6. Implement unified filters (period/gudang/mode/material/supplier/status/order/requested/promise/receipt date where supported, cutoff distinct, case/actor/references) applied before aggregate and pagination, same safe projection between report/export and screens, cursor stable. FR48 M report filter/preview/export/history (supported formats only, server generated, size bounded, proper authorization). Never export private raw/evidence by default. Data summary and definitions/lineage; export uses same filter snapshot or clearly refreshed result.
7. Tie resolved/approved UC17 changes to recompute and aged/read models; ensure original KPI/run historical results remain queryable with version, no automatic changes from simply marking tasks resolved. Dashboard needs meaningful output and actionable links, target per role conditional; no actual frontend changes.
8. Document KPI formulas from source and oracle scenarios, proposed vs approved parameter statuses, endpoint DTO/report semantic map, read model stale/recompute behavior and evidence needed; ledger Phase07. No testing.

OUTPUT: scoped metrics/dashboard/scorecard/configuration/reports/filter logic and contracts, FR-47/49 target handling, UJI/ACTUAL availability distinction. Status IMPLEMENTED_NOT_TESTED, stop.
```

## Phase 08 — Finalisasi backend statis dan gate readiness

```text
ROLE: Backend Technical Lead + Security/Release Reviewer.
TARGET: Phase08 backend-only final closure. Baca Bagian A v2.0, all ledgers Phase00–07, actual source/schema/contracts. Tujuan memastikan implementasi penuh backend before first test, NOT testing.

NO TEST POLICY: jangan lakukan testing apapun, build/lint/typecheck, run server/API/smoke, migration execution/seed/rollback, browser, benchmark, or test DB; jangan buat/edit suite test. Baca source/tests/config/diff dan tulis test SPEC only. Gate09 baru boleh execute. 

KERJAKAN:
1. Trace all 24 UC, FR01–50 and NFR01–20/BR01–14 to actual code/migrations/API/policy. Audit original UC01–16 not lost, 17–24 actually mapped, 18 report vs24 verify distinct, UC-16 internal, 4 role only, Management verification/admin permission. Inspect existing code and fill actual implementation gaps in backend only. Jangan menambah role/UC sendiri atau claim pass.
2. Check static dependency closure migrations, backfill/upgrade from deployed revisions, constraints, indexes, grants, optional source formats, schema/contracts version, safe backward compatibility, dev/test data separated. Compile mentally/types via static inspection only; no build/typecheck. Prepare exact migration commands and disposable DB strategy for phase09, no apply now.
3. Review authorization at request/action/object, warehouse/mode/assignment, final queries and counts/aggregate/export, evidence/download, replay, events and admin. Maker/checker UC17/23, raw immutable, UC24 only actual execution, no public register, no direct ERP writeback, no alternate self-approved convenience path. Confirm permission matrices and API error/nullable semantics.
4. Review atomic mutation+audit+idempotency+outbox, stale preview/pair/revision, unique events/case/return linkage, exact decimal, UTC/WIB boundaries/preserved microseconds, graceful worker recovery, source lineage, correct status propagation, admin session revocation. Close all required static gaps, not generate fake result. Validate source prerequisite flags and actual feature statuses.
5. Final API freeze: record route/DTO/request/response/error/pagination/filters/action availability, revision/commit/fingerprint, shared enums, source and examples UJI (not run). Provide actual endpoint mapping per menu/UC, notes how previous routes remain compatible. 
6. Write FULL_BACKEND_GATE_MATRIX.md (spec only, no suite edit/run): cover 24 UC, FR/NFR, unit/rules, PG fresh/upgrade/replay, rollback strategy, concurrency/idempotency, API auth/scope and negative cases, evidence, event retry, KPI exact oracles, latency/performance measurement, server health and contracts. Define required vs conditional, explicit evidence and fixture IDs. Don't hide missing requirement as optional. Read existing tests only for coverage gaps.
7. Produce BACKEND_READINESS.md: all required code paths complete (or INCOMPLETE/BLOCKED with gap), no test performed, migration drafts/contract freeze, fixture prerequisites, exact revision/diff. If any required functionality unfinished, finish before gate or stop BLOCKED; don't proceed to frontend.

OUTPUT: BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED only if static closure is complete on scoped target, else INCOMPLETE/BLOCKED. PHASE_LEDGER + FR/UC trace + gate plan. Stop for Phase09.
```

## Phase 09 — GATE BACKEND FINAL: pengujian menyeluruh hingga seluruh backend PASSED

```text
ROLE: Lead Backend QA Engineer + Backend Remediation Lead.
TARGET: Phase09 is the FIRST authorized testing phase. Require BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED from Phase08, actual frozen backend revision (branch/commit/diff identity), source/contract and gate matrix. Baca Bagian A v2.0 and AGENTS.md. Frontend implementation remains frozen. All mandatory backend UJI coverage must actually PASSED before Phase10.

TEST POLICY: Testing now permitted for backend only. Create/update tests as necessary, run actual commands from repo; no frontend E2E/design changes. Use disposable UJI database/fixtures only. No live ACTUAL/prod data, unauthorized external Erasoft calls, production migrations or destructive operations. Do not fake/skip/disable tests to get PASS.

KERJAKAN:
1. Identify repo actual package manager/scripts, dependencies, Postgres version/env, private test credentials via authorized mechanism, test service/worker setup. Prepare isolated UJI DB, fresh migrations, upgrade from prior supported baseline incl actual legacy/replay migration path, rerun/rollback or documented safe forward-repair, backup/restore where relevant. Execute only safe test DB operations. Record exact revision, environment, commands and real logs.
2. Run all mandatory existing backend suites + add missing coverage for 24 UC / FR01–50 / NFR01–20 relevant backend. Unit/domain rules, service/repository integration with real PostgreSQL, API/auth negative + concurrency/idempotency, migration tests, health/server/worker/evidence, lint/typecheck/build applicable backend/shared packages. Do not accept mocks-only for DB/transaction/RBAC concurrency. Include opt-in PG tests if mandatory; enabling required environment flags safely. If environment insufficient, BLOCKED, not PASSED.
3. Required functional scenarios:
   a. Five import types stage/validate/preview/commit/cancel/replay/tampered/stale/warnings, duplicates invalid, source hash/sheet/line; valid source mapping/fixtures XLS/CSV/XLSX only where contract approved; unsupported source explicitly blocked; FR25–30 adapters/local tools as applicable. Cross actor/scope replay refused, atomic failure rollback.
   b. Inbound: requested vs initial/effective commitment as-of, changed date doesn't overwrite initial; partial receipts OPEN, final SHORT/OVER/MATCHED, final correction rejection/legal revision, duplicate/out-of-order receipt, UOM mismatch, discrepancy final vs overdue OPEN. Actual order date filter only present source; history filters item/PO/supplier/period/receipt date/status with boundary and source-lineage.
   c. STOCK/COUNT: zero actual vs missing/not counted/out-of-population/count-only/stock-only, same vs different cutoff, UOM mismatch, exact positive/negative and matched; sample net0 abs10 same UOM, no mixed unit total; duplicate pair, stale fingerprint, concurrent save/replay, evidence target and checksum READY/download denied until ready. Historical run remains unchanged, case investigation with proof and verification. 
   d. UC-17: W/P proper domain request reason/evidence, staged error cannot be approved as committed, M authorized distinct approves/rejects; W/P/Production cannot approve; unrelated M/no permission denied; cross-warehouse/mode/target denied; stale race rejected, no-op/replay correct; raw unchanged, new version/supersession and before/after audit; recompute new version pending/ready and historical result retained. Final immutable receipt not bypassed.
   e. UC-18: W report with actual receipt and quantity/condition/evidence/optional quarantine. Ordered100 rec80 damaged5 shortage20, accepted75; overdelivery and UOM validation; no double-count. P cannot create W report and UC-18 cannot verify physical outcome. 
   f. UC-19 case P unique source/issue, assignment/target, external communication recorded, evidence/resolution, authorized W physical/M evaluation verifier, invalid transitions and no self-approval as needed; duplicate event not duplicate case.
   g. UC-20/21/24: P disposition RETURN/SEPARATE/REPLACE/ADD with confirmed qty/reference; allow version change only before execution; no return without approved case and official ref, quantity bound; W physical verification separate UC24, before execution/stale/missing evidence denied; stale decisions/duplicates/replay handled, verified linked return & damage state consistent, P cannot fake physical verify. No ERP writeback/stock mutation. 
   h. UC-22 M assigns relevant P, P submit resolution/evidence, M authorized verifies/returns; unauthorized/own resolution denial; task close not KPI changes. UC-23 M maker & distinct M checker, weight 100, version/range/effective overlap, self approval reject, stale/concurrency, no unapproved score; historical score uses policy valid at time.
   i. KPI oracles: OTD-R/OTD-C/S-LEAD/QMR/S-FILL/S-CHANGE and I-VAR/I-EXACT/I-COVER/I-REPEAT per locked source formula, population and exclusion including open backlog, same UOM, null≠0, denominators, no target/rank if policy or required component missing, score exact contribution. Assert weighted examples only isolated UJI fixtures not official. 
   j. Four role dashboards actual DTO, filter date/WIB/cursor/warehouse/mode, aggregates final scope, priority/action links, chart grouping data, safe report preview/export data matches filter/period with scope/limits and no private disclosure. Conditional metric availability and missing reason; WO reference validation and FR50 optional (if approved/available) never modify underlying domain.
   k. Notifications transactional outbox after commit, rollback no delivery, event/recipient dedup/retry/lease recovery, stale/revoked scope, unread/mark own independent case, relevant four-role flow, no broad broadcast, manual refresh/freshness timestamps, measure internal latency but no realtime claim. Audit actor/target/ref/time/results incl failures/approvals/admin, append-only. 
   l. Auth/RBAC: 4 roles only, no public register, authorized M administrative account create/disable/role/scope/reset/revocation, ordinary M not admin, no auto grant, no self privilege escalation/last-admin accidental removal, cross role/gudang/mode/object/direct endpoint/report/evidence/event/replay denied, actual permission changes affect session. Production read-only, M cannot arbitrary edit source, W no admin. Verify auth expiry/401/403/404, invalid input and conflicts, stable cursor microseconds and midnight WIB exclusive. Check confidential fields/log/exports redacted.
4. Run API runtime smoke on isolated environment (auth/read/mutation workflows/services/health/worker). Measure process/latency NFR04/19 with UJI data and actual timings, not fabricate threshold. NFR05/20 user-facing criteria reserved frontend gate/UAT. Record ACTUAL source/Fit-gap/stakeholder validation not covered.
5. For each failure, diagnose root cause, correct backend incrementally preserving invariants, add targeted regression, rerun failing and impacted tests, then FULL mandatory backend suite on final revision. If static unimplemented gap, complete backend before claiming pass. No loose assertions, bypass scopes, hard-coded expected, broad skip, changed tests to hide defect. 
6. Produce BACKEND_GATE_REPORT.md: exact final backend revision/diff identity, commands with exit codes, actual number pass/fail/skip per suite, migration fresh/upgrade/rollback/restore outcomes, 24 UC + FR/NFR traceability including negative cases, fixture and logs/evidence, known conditional exclusions and blockers. If missing mandatory environment/case/coverage, FAIL or BLOCKED. Don't count skip as passed.
7. **Declare BACKEND_PASSED only if every mandatory UJI backend case and suite relevant to committed scope actually passes, no integrity/security/correctness blocker, all required migrations/contracts finalized.** Record frozen BACKEND_CONTRACT.json or actual API spec/hash with revision. ACTUAL/UAT/prod release separated. STOP and report; no automatic frontend start.

OUTPUT: measured backend gate evidence and actual status BACKEND_PASSED or FAIL/BLOCKED. If fail, remain Phase09 until fixed and all mandatory tests rerun PASSED. No frontend implementation permitted before.
```

## Phase 10 — Frontend foundation, navigation, authentication & design system

```text
PHASE 10 — FRONTEND FOUNDATION

Baca SIRIS_Improvement_Backend_First_Phase_Prompts.md Bagian A secara penuh, AGENTS.md, ledger 00–09, BACKEND_GATE_REPORT.md dan kontrak backend beku. Jangan menjalankan phase lain.

ENTRY GATE: backend wajib BACKEND_PASSED pada revision/diff identity yang sama dengan API/schema hasil Phase 09. Jika laporan tidak ada, scope tidak lengkap, gate FAIL/BLOCKED atau kontrak berubah sejak pengujian, STOP. Kembali ke Phase 09, bukan membuat mock API agar UI jalan.

NO TESTING: pada Phase 10–14 dilarang menjalankan unit/integration/browser/E2E/smoke, lint, typecheck, build, dev server, migration/seed, request runtime, benchmark, atau mengedit test suite untuk verifikasi. Boleh inspeksi source/config/contract/diff dan menyusun acceptance matrix tertulis. Testing hanya Phase 15. Jangan aktifkan hook yang mengeksekusi tes/build secara otomatis.

KERJAKAN:
1. Audit frontend actual secara statis: routes/layouts, auth/session, shared components/query cache, API clients, role/menu guards, current features/URLs, styles and responsiveness. Reuse existing architecture, dependencies, visual language, accessibility and working flows; jangan buat aplikasi kedua, halaman palsu atau redesign yang memutus alur UC lama.
2. Create/update server-contract-aware client and typed DTO handling for actual frozen endpoints only; support actual cursor/date filters, scoped requests, validation/error mapping and idempotent submissions. No hardcoded backend values/paths incompatible with contract; no dummy data masquerading as ACTUAL/UJI. Backend contract discrepancy = stop impacted feature, reopen Phase 09; never adjust backend secretly.
3. Login uses existing authorized provisioning; no public registration or self-select privilege. Server derives role/capabilities/gudang scope/mode. Logout clears session and role/scope-related caches. Proper 401, 403, 404, session expired, permission changed/disabled states; distinguish missing vs forbidden without revealing unauthorized IDs. Redirect role-aware default routes. No separate Admin/Superadmin role, separate login or admin dashboard. Management user with explicit administrative grants gets Administration sub-area; ordinary Management doesn't. Production read-only in operational domain except permitted conditional coordination.
4. Reconcile route/menu hierarchy with Bagian A §7: all four role shells, active menu, sidebar/header, responsive tablet/mobile, breadcrumbs if needed, user identity/warehouse/mode labels, notifications and profile. Preserve old deep links via safe alias if applicable; don't expose unauthorized menus or direct data/actions. UI guard is UX only; server remains authority.
5. Shared design components: page title/purpose, named table section + column header + sort if server supports, filter bar with visible selection/reset/date field + range, server pagination, state badges with plain-language text, evidence detail/upload contract, before/after comparison, case timeline/PIC/target, field errors, confirmation dialogs for sensitive actions, progress/recompute/outbox status, empty vs no records vs no source vs insufficient permission vs stale/error/loading. Prevent duplicate mutation while pending; use actual status, retry only with correct idempotency key.
6. Dashboard frame for four roles: role-specific cards with period/source/freshness, authorized warehouse selector, action priorities and drilldown; shortcuts and workflow at bottom; charts only on dashboard. Don't insert unsupported metrics, invented thresholds or percentage. Unavailable reason from DTO; clear UJI labeling where appropriate. Prefer Indonesian labels meaningful for users; technical KPI code only in tooltip/details.
7. Centralize formatting: Asia/Jakarta display, timezone-aware inclusive/exclusive query boundaries, decimal/UOM without silent truncation, null distinct from 0. Correct filter state scoping between role/warehouse/mode, accessible keyboard/focus/labels/error text and responsive table behavior. Treat permissions and scope as per-session server state, not frontend role-name assumptions.
8. Produce static route/menu matrix, reusable component inventory, auth and API mapping ledger. Make UI foundations complete but leave domain page implementation to phases 11–14. No testing or server execution.

OUTPUT: PHASE_10_LEDGER with file changes, four-role/menu mapping and admin capability guard, API revision, NOT RUN, status IMPLEMENTED_NOT_TESTED or BLOCKED. Stop at handoff.
```

## Phase 11 — Warehouse: inventory, inbound, stock reconciliation and physical verification

```text
PHASE 11 — WAREHOUSE FRONTEND

Baca Bagian A, Phase 09 BACKEND_GATE_REPORT/contract dan Phase 10 ledger. Entry gate BACKEND_PASSED on same backend revision. Implement only Warehouse frontend with real frozen API. NO TESTING/BUILD/LINT/TYPECHECK/RUNTIME/BROWSER/MIGRATION/SEED/TEST-SUITE EDIT; test only Phase 15. Do not modify backend; a required backend fix reopens Phase 09.

KERJAKAN:
1. Dashboard Warehouse: actual total material types, received quantity/movement, low/out-of-stock only if threshold/source valid, reconciliation discrepancies and count coverage in correct UOM, damage/open correction/pending verification/stock case priorities; chart movement only if data supports, Top 5 by comparable movement units or present count-based grouping with explicit denominator. Display period, source refresh/cutoff, drilldown and action shortcuts; workflow at bottom. Do not mix kg/pcs/other UOM totals or treat inventory snapshot as real-time stock.
2. Daftar Barang: named “Saldo Stok per Material” table, material/SKU search, warehouse/location if valid, source balance/available quantity distinctions, UOM, snapshot timestamp, status. Detail with source-lineage and related history/inbound/stock/count, no manufactured fields. Barang Keluar: movement source per FR-27/46 if available; scope and date filters, quantity, destination/reference if actual, no ERP outbound transaction.
3. Barang Masuk (UC-03/04/05/07/16): import RECEIVING through existing preview/validation/commit contract and row-level errors/warnings; reference inbound/PO, expected/commitments, partial vs final, discrepancy, receipt time, accepted/damaged quantity if supported and source actual, evidence. Name table “Riwayat Pesanan Masuk”; filter period and explicitly selected date type (order date only when field exists), SKU/material, PO/inbound, supplier, warehouse and status. Pending/missing data distinct from no results; show actual source date and no guessed order date. Surface actionable exception linked to case or supplier follow-up with appropriate permissions.
4. Rekonsiliasi Stok (UC-09/10/11/12/13/14/15/16 + FR-43): STOCK & COUNT import, cutoff/source pair step, eligible population, actual counted zero vs not counted/no matching source/UOM incompatibility, preview results per material/UOM, pair fingerprint and stale re-preview, save correct dedup/idempotency, history and evidence lifecycle PENDING/READY/FAILED, authorized download. Investigate stock discrepancy: issue/PIC/reason/evidence/action/status/verification workflow per backend permission. No inventory adjustment, no automatic closing from mere read or unrelated edit.
5. Barang Rusak: UC-18 report tied to receipt/source, defective qty/UOM/condition/category/evidence/remarks and quarantine/segregation if recorded; validate based on actual receipt, not order quantity. Separate view/inbox “Verifikasi Barang Rusak” UC-24 with Purchasing decision and linked return/replacement info, actual physical outcome/evidence/date/qty, confirmation/rejection/issue follow-up according to frozen state machine. Cannot decide supplier disposition, fake return, edit verified decision, or apply stock changes. UC-18 report does not imply UC-24 verified. Show verified/awaiting action clearly distinct.
6. Koreksi Data UC-17: issues and committed revision requests from own Warehouse domain. Show source row/reference, missing/invalid data reason, old/new values, required evidence and comparison, draft/submit/cancel rules, Management verifier decision and reason, new revision/recompute status. No direct edit of raw/committed source, no Warehouse approval. Staging correction only through valid import workflow, never bypass FINAL invariant.
7. Notifikasi and Riwayat Aktivitas: scoped events, unread/read and relevant deep links; audit table named, filters date WIB/action/reference/item/batch/status/source as applicable; evidence/lineage with permissions. Read or dismiss notification does not resolve business issue.
8. For each page implement actual API conditions: authorized scope, empty/partial/null/stale, failures, form state and accessible confirmation. Ensure columns and actions are understandable without technical code. Charts only dashboard, clear no-source reasons, no fake quantities. Use shared design system and the same routes where safe.

OUTPUT: Warehouse route/page/action matrix mapping all relevant UC and FR, changed paths/contracts, outstanding conditional fields, NOT RUN. IMPLEMENTED_NOT_TESTED or BLOCKED. Stop.
```

## Phase 12 — Purchasing and Production: supplier workflow, schedule, coordination

```text
PHASE 12 — PURCHASING & PRODUCTION FRONTEND

Baca Bagian A, Phase 09 gate report and frozen contracts, Phase 10–11 ledgers. Backend must be BACKEND_PASSED unchanged. NO TESTING, BUILD, LINT, TYPECHECK, RUNTIME, BROWSER, MIGRATION, SEED, TEST-SUITE EDIT. Implement frontend only; backend issue means stop affected work and reopen Phase 09.

PURCHASING:
1. Dashboard: delivery performance requested vs committed date, actual lead time, quantity mismatch/fill, changed commitments, eligible supplier/population and conditional quality metrics, overdue open vs final shortage/overdelivery, cases waiting response/disposition/return verification, KPI period/source/denominator; show target only approved. Charts only dashboard and actionable drilldowns, shortcuts + workflow below. Source unavailable -> reason, not invented supplier availability or defect values.
2. Monitoring Pengiriman (UC-01/02/04/05/06/07/16): EXPECTED and COMMITMENT import preview with row validation, missing data handling, warnings and commit; track original/effective promise, requested date, receipts, final/open statuses, deviation and history. Filter period, date type, SKU/PO/supplier/warehouse/status; “Tanggal Pemesanan” only if actual field. Show correction UJI request for Purchasing domain UC-17 (form before/after, source, evidence, reason, submit, decision by Management), no approve/raw overwrite. Material WO reference where authorized, no write to WO.
3. Tindak Lanjut Supplier (UC-19): case/inbox with exception source, PIC, target, priority based on actual rules, communication timeline and evidence, recorded external contact and confirmation, status transitions, resolution submission/return for revision/authorized verification. Supplier identity and contacts only sourced/authorized. No invented message sending, supplier login or portal; explicitly label “Catat Komunikasi Supplier”. Linked cases rather than duplicate case for same issue.
4. Penanganan Barang Bermasalah (UC-20): actual damage report UC-18 and issue evidence, options “Pengembalian/Retur”, “Simpan Terpisah”, “Minta Penggantian”, “Minta Penambahan” as allowed by source/case. Show justification, qty/UOM, decision owner/date/revision, target, supplier confirmation if required. Disable invalid transitions; only prior to execution if allowed may revise decision. Route to return or follow-up and Warehouse physical verification UC-24. Purchasing cannot verify actual physical result or adjust official stock.
5. Retur Barang (UC-21): link approved decision, official external reference and status, quantity, communications/evidence, target and physical verification status; authorized transition actions only, not create fictitious formal ERP return or final verification without evidence. Data Supplier: actual authorized master/contact read/update only if existing backend scope permits; no master-data duplication or external invitation. Kinerja Supplier UC-08: per metric & period, numerator/denominator, source and exclusion, original vs latest data basis, approved policy/score where available, status pending/unavailable. No rank without valid score/config/comparable population. No charts on non-dashboard page.
6. Notifications, activity, assignments from Management UC-22: scoped relevant events, task acceptance/resolution evidence, due dates, Management verification outcome; no self-review. Filter history case/period/actor/action/PO/item/supplier as supported.
7. Maintain required tables and understandable headers/forms, filter reset, actual backend errors, safe actions and recomputation status. Use real contract only.

PRODUCTION:
8. Beranda limited to authorized WO/material references, relevant inbound status and alerts, period/warehouse/ref filters and drilldown as data allows. No management supplier score, vendor communications, stock corrections, inventory posting or production execution. If WO/ACTUAL source unavailable, display “Referensi WO belum tersedia” and scope reason; never simulate production schedule as fact.
9. Kebutuhan Material WO UC-06: read-only linked reference, WO identifier, material/SKU, required qty/UOM/date only if source, inbound/receipt relation and source date/freshness/status; filter WO/material/date. Conditional FR-50 coordination: if approved and implemented backend, permitted request/info thread linked to WO and authorized recipient W/P; audit and notifications. Otherwise clearly conditional/not available. No new manufacturing UC, forecasting/MRP/work order mutation. Own authorized notifications and history if contract supplies.
10. Verify static menu coverage against 24 UC table and backend contract. Every visible action must correspond to authorized API; leave unsupported/conditional metrics reason explicit. Do not introduce fifth role, alternate admin menu or generic fake approval.

OUTPUT: Purchasing and Production route/page matrices, UC/FR trace, changed paths, conditional dependencies, NOT RUN, IMPLEMENTED_NOT_TESTED or BLOCKED. Stop.
```

## Phase 13 — Management: analytical decision-making, verification, scorecard and administration

```text
PHASE 13 — MANAGEMENT FRONTEND

Baca Bagian A, gate Phase 09 and frozen API contracts, all prior ledgers. Backend must still BACKEND_PASSED. NO TESTING/BUILD/LINT/TYPECHECK/RUNTIME/BROWSER/MIGRATION/SEED/TEST EDIT. No backend workaround/fake UI data; reopen Phase 09 if contract change needed.

KERJAKAN:
1. Dashboard Management: period/gudang authorized and freshness/mode, supplier on-time/quantity/quality if eligible metrics defined, inventory discrepancy/accuracy/coverage, open backlog/late cases/corrections/returns/tasks and items needing verification. Show charts only on dashboard, cards with numerator/denominator or detail links, priorities/PIC/target and shortcuts + workflow below. Stockout/return/backorder/days of supply/cost only from approved source/formula and availability; otherwise explicit unavailable or hide with reason. No synthetic business values. Role aggregate limited to Management authorized scope. Production risk only valid WO linkage/method.
2. Monitoring Persediaan and Monitoring Rekonsiliasi: named tables/detail with material/SKU, cutoff, available stock, counted, variance per UOM, pair/run/version, evidence, count coverage and missing reason, status & PIC, filters. Drill down to authorized historical record, batch/line and evidence. Management oversight/authorized review per case workflow, not arbitrary source editing or stock adjustment.
3. Evaluasi KPI Supplier & Scorecard UC-08/23: understandable label, population, numerator/denominator/basis and exclusion, valid dates, actual target comparison, weights, version, contribution and final score. Export/inspect where authorized. No score/rank when policy not published, required inputs absent or comparable population invalid. Historical score frozen on historical inputs/policy; show as-of and current re-evaluation separately. Charts only Dashboard.
4. UC-23 Management configuration: parameter form for authorized maker to propose valid weights (sum 100), targets, directions/units, effective dates, rationale; version lifecycle draft/pending/approved/effective/retired per actual backend. Separate review inbox/action for distinct authorized Management checker; immutable submitted values, compare previous/proposed, approval/rejection reason, conflict/stale state. Ordinary Management may read when permitted but cannot change config; no self-approval or approving by role switch. Never embed default “official” weight/target if not provided.
5. Rekomendasi Tindak Lanjut UC-22: create from eligible KPI/case link with action/PIC Purchasing/target/reason, assignments list/detail, progress/receipt of evidence, return for revision or verify completion by authorized Management distinct from resolution submitter. Explicit workflow states; closure is not an instant KPI improvement.
6. Verifikasi Koreksi Data UC-17: Management authorized queue filter requester/domain/gudang/status/date/ref; compare before/after, source line and evidence, reason/version/impact, approve/reject with required reason/confirmation, permission and distinct-account guard, stale/concurrency state, supersession/new revision and recompute status. No direct editing data on verifier page, no ability to approve own submission, no Warehouse/Purchasing verifier lane. Data corrections remain auditable.
7. Laporan FR-48: inventory/reconciliation/supplier/other approved reports, period/date field/filter, preview with same scoped dataset as export, columns/units/source/as-of/coverage, actual export endpoint & permissions. Don't add confidential data or generate report with invented values. Notifications/activity tables with scope, entity deep links, source, actor/date/result. Clear business event vs audit event separation.
8. “Administrasi” sub-area only accessible to authorized Management accounts: user list/create (internal provisioning), role allowed only W/P/M/Production, warehouse/scope and explicit permission grants, enable/disable/reset credential with safe flow, audit administrative changes and revoke/refresh session as supported. Ordinary M sees no admin capability unless permitted. No public register, no fifth role, no “Superadmin login” or independent dashboard, no self-grant/escalation, no plain credential exposure, no unauthorized export. Keep business verification permission, KPI maker/checker permission and user management capability independent. Handle last authorized administrator constraint; never use role selector to self-change.
9. All Management sections share navigation, consistent named table headers/data filters, accessible form controls/loading/empty/error/stale states, audit/provenance. Group submenus logically; no arbitrary new role/entity to match old mockup. Preserve existing pages and routes where safe.

OUTPUT: Management route/permission matrix incl ordinary M, admin-capability M, UC-17 verifier M, UC-23 maker/checker M (accounts, not additional roles); file changes + UC/FR trace; unresolved data/SOP blockers; NOT RUN, IMPLEMENTED_NOT_TESTED or BLOCKED. Stop.
```

## Phase 14 — UI/UX integration, all UC coverage and static finalization

```text
PHASE 14 — FRONTEND INTEGRATION AND STATIC FINALIZATION

Baca Bagian A, Phase 09 gate, Phase 10–13 ledgers. Backend revision unchanged and BACKEND_PASSED. Finish frontend statically before Phase 15. NO TESTING OF ANY KIND, NO BUILD/LINT/TYPECHECK/RUNTIME/BROWSER/REQUEST/MIGRATION/SEED, NO TEST SUITE EDIT. Do not claim PASSED. No backend change; contract mismatch requires Phase 09 re-gate before frontend continues.

KERJAKAN:
1. Walk through source statically for all four roles/login to logout, deep links, route guards, DTO actual usage, each 24 UC, read/action permission, transitions, filter consistency, report/audit/notification coverage. Fill missing frontend implementations according to frozen backend. UC-16 import validation is an embedded workflow, no need duplicate stand-alone menu; UC-24 separate visible action/queue from UC-18. Ensure old UC-01–16 remain accessible and functional by intended role; no duplicate pages or rename that loses domain meaning.
2. Complete cross-role user-facing flow and links without widening read scope: W receipt/exception/damage/stock discrepancy -> P supplier case/external log/disposition/return -> W physical verification -> P/Management authorized review/output; W or P correction request -> M authorized verifier decision -> requester sees new version/recompute; M recommendation -> P resolution -> M verifies; M maker -> distinct M checker for UC-23; authorized Production sees linked WO/material reference and coordination when allowed. Every actual mutation has pending/success/error/forbidden/conflict/stale state; a UI success toast never substitutes server commitment.
3. Notifications for all four roles only relevant authorized recipients; implement unread/mark own, actual status and deep links. No broadcast, no leak on changed permissions. Update scoped query cache after committed mutation and explicit refresh; polling only if actual architecture supports and labelled; render data freshness/last source timestamp and observed stale/pending states. If WebSocket/SSE not part of verified contract, no claim realtime or phantom connection. BR-14/NFR-19 are internal timely visibility/freshness with measured evidence later, not ERP live sync.
4. UI labels: Indonesian semantic names instead of I-VAR, OTD etc as main labels; technical metric codes in detail/tooltip. Every table meaningful section title and column labels, units/date semantics, correct scope and search/reset/date range/filter/pagination. Warehouse receipt/history find by SKU/code and PO; actual order date field/filter distinct from requested, commitment and receipt dates (metadata missing -> reason, no fallback pretending). Audit history distinguishes import, change, approval, disposition, communication, evidence and actual actor. Dashboard charts only; other pages tables/filter/forms/detail/timeline. Dashboard output first; shortcuts/workflow below. Avoid redundant decorative heading/copy.
5. Make missing/unsupported/insufficient denominator/empty/zero/invalid-source/draft states distinct. Keep UJI and ACTUAL separate in filter, UI and cache. No fictional ERP synchronization, supplier score, production plan, contact, cost/stock, or business result. No optional field elevated to mandatory without evidence.
6. Static responsive/accessibility review: label/control association, tab order, focus, confirmation/error recovery, text not color alone, table overflow and responsive navigation. Ensure disabled/missing permissions no hidden action leaks; no hardcoded roles for auth authorization. Session revoked/logout/role change clears data; all API requests preserve server-authorized scope. Safe date formatting, decimals/UOM, export filters.
7. Produce FRONTEND_GATE_READINESS.md: mapping 24 UC × route/action × role/grant × API/DTO/version × UX states × test scenario planned, actual UI page inventory by role including conditional/admin sub-area, linked flow map, unresolved dependency list. Distinguish code inspection from run evidence. Update final readiness ledger. Check no backend change from passed baseline, and all mandatory frontend scope completed statically. If missing mandatory contract/data/funct, BLOCKED and do not gate incomplete release.

OUTPUT: FRONTEND_IMPLEMENTATION_COMPLETE_NOT_TESTED or BLOCKED; backend final revision unchanged; handoff to Phase 15 only when mandatory implementation complete. No testing artifacts claimed as run. Stop.
```

## Phase 15 — GATE SISTEM FINAL: frontend, E2E and complete backend regression

```text
PHASE 15 — FINAL INTEGRATED SYSTEM GATE

Only after Phase 09 BACKEND_PASSED and Phase 14 FRONTEND_IMPLEMENTATION_COMPLETE_NOT_TESTED. Read Bagian A, repo actual scripts/AGENTS, backend gate report and frozen contract, all ledgers. This is the FIRST frontend execution/testing phase. Run tests against isolated UJI environment; production/ACTUAL data access, deploy, external messaging and destructive operations are not authorized. Record actual results, not promised ones.

KERJAKAN:
1. Confirm exact code revision/diff and dependency lock, backend contract identity, isolated UJI PG with migrations and fixtures; prepare actual runtime (backend/worker/frontend) per repo, secure test account provisioning. Use one or more accounts for each W/P/M/Production in permitted and denied scopes. Have distinct Management users for UC-17 approval/admin and UC-23 maker/checker as necessary; these are users/grants within four roles, not additional roles. Include ordinary M without permission, revoked/expired user and unauthorized scope. Do not invent credentials in report or bypass login.
2. Run all mandatory frontend unit/component/integration suites, lint/typecheck/build applicable, actual API and DB-backed E2E browser suite, full backend regression per Phase 09 (including required real PG opt-in and migration checks on final version). Add/update coverage now only as necessary to test real behavior; preserve previous regression assertions. No skipped mandatory cases, mock-only substitution or screenshots used as sole evidence. Capture exact commands, exit codes, counts and failure logs.
3. Execute end-to-end trace of UC-01–24 with actual source fixtures and authorization claims. At minimum:
   - UC-01/02/03/16: all corresponding inbound import types validate/preview/commit, invalid rows/duplicates/missing data, source and warning history, replay and stale recovery. UC-04/05/07: show unique exception, scoped alert, history and detail. UC-06 Production read-only WO/reference or explicit conditional state, other role allowed reference; no edit. UC-08 supplier metrics correct and visible with source/population.
   - UC-09/10/11/12/13/14/15: STOCK/COUNT import, eligible cutoff/UOM/count zero/missing, reconcile preview/save/stale/replay, evidence lifecycle and actual authorized download integrity, discrepancy history and metrics, activity trace; role/warehouse/mode isolation. Case investigation FR-43 where mandatory. Validate net/absolute per UOM, not cross-unit aggregation.
   - UC-17: W/P request own domain with before/after/reason, distinct authorized M decision and audit/new version, reject invalid/unauthorized/stale; applicant sees status/recompute; no direct update or unauthorized approval, raw source unchanged. Staging errors handled separate from committed correction.
   - UC-18: W report actual damage qty/evidence and record quarantine if applicable; user sees awaiting action. UC-19: P creates/opens supplier case linked exception/actual source, records external communication, evidence & resolution. No live external message sent. UC-20: each applicable approved disposition option with valid qty; UC-21: permitted return states with actual test reference; UC-24: W independently records physical verification, linked state/evidence, denial of premature/out-of-scope verification. No ERP writeback, no double counted damage/shortfall. UC-18 and UC-24 separate action paths.
   - UC-22 M creates/assigns recommendation, P receives and resolves with evidence, M distinct authorized review, closed or returned; UC-23 M proposes valid configuration, distinct authorized M approves, invalid sum/effective date/self approval denied, score uses approved version and historic score remains tied to old policy.
4. Navigation/login/logout and lifecycle E2E: exactly four role types, relevant sidebar/routes and dashboard, ordinary M no Administration, authorized M provisions W/P/M/Production with allowed scope/permissions (no new role, no registration), reset/disable and session revocation; unauthorized direct routes/API/external IDs/exports/evidence/notifications denied. Read scope and mutate scope tests for each role and warehouse/mode; no client-only guard as security measure.
5. Cross-role flow integration evidence: two or more actual browser sessions for W->P->W UC-18–24 and W/P->M->W/P UC-17, M->P->M UC-22, M->M UC-23, Production linked read-only. Verify transaction commit, notification persistence, no duplicate event/read-state isolation, recipient filtering, freshness timestamp/manual refresh and measured latency in UJI. Report exact observed latency/method only; no real-time/ACTUAL Erasoft claim. No business action triggered merely by reading notification.
6. UI output/UX: all role dashboards truthful to dataset, metric context/source/denominator and priority drilldown, chart only dashboard, shortcuts/workflow below, table titles/headers, filter order date from actual source (or explicit unavailable), receipt/commitment date distinction, item/SKU/PO/supplier/period/status filters, pagination and export correspondence, decimal/UOM/tz boundaries, handling absent/0/stale/error/forbidden/loading. Verify accessible keyboard and responsive layouts at practical viewport sizes; capture meaningful actual screen evidence per role/page and action outcome, with no secrets or real personal data. Do not claim stakeholder usability solely from internal test.
7. For each failure: save evidence, identify root cause, fix targeted frontend then rerun all affected cases and complete mandatory final suite. If backend must change, STOP frontend gate, reopen Phase 09 and obtain fresh BACKEND_PASSED with revised frozen contract; adapt frontend, redo Phase 14 readiness where affected, rerun full Phase 15. No weakening rules, tests or authorization for a green report. A failed/interrupted required run is FAIL or BLOCKED.
8. Final deliverables: SYSTEM_GATE_REPORT.md with exact final revision, actual test results/commands/env/log hashes, all 24 UC evidence matrix, FR01–50/NFR01–20 status and conditional exclusions, four role/menu/RBAC matrix and case/notification cross-role evidence, screenshots/recorded UI evidence, known blockers and source prerequisites; actual measured NFR and data availability; stakeholder UAT checklist and ACTUAL release prerequisites. Also updated README/demo guide and artifact references to existing project structure, example UJI input with privacy-safe labels.
9. Declare SYSTEM_PASSED only if mandatory backend regression + frontend + integration + UJI scenarios and security/data invariants actually passed on SAME final revision, no mandatory fail/blocked/skipped. The overall UJI pass cannot assert real business improvement, actual ERP feature gap, mitra SOP adoption, production readiness or stakeholder sign-off. Separately mark those NOT VERIFIED/BLOCKED until evidence supplied.

OUTPUT: SYSTEM_PASSED or FAIL/BLOCKED, actual counts and demonstrable UJI evidence, explicit remaining stakeholder/data/ACTUAL blockers. No automatic push/merge/deploy.
```

---

# BAGIAN C — FINAL ACCEPTANCE, DECISION CHECKLIST DAN HANDOFF

## 9. Definition of done (target UJI)

| Area | Acceptance wajib | Evidence |
|---|---|---|
| Scope | 24 UC, UC01–16 preserved, UC17–24 correctly separated; BR01–14/FR01–50/NFR01–20 traceability with approved conditional exclusions | UC/FR/NFR ledger + source paths + gate coverage |
| RBAC | Exactly four roles, Management administrative capability independent of business permissions; no register/fifth role; scoped auth server-side | API negative/positive, user lifecycle, UI permission matrix |
| UC-17 | W/P own domain submit, distinct authorized M review, source immutable, revisions and audit; stale/replay/scope handled | Actual approval/rejection and version trace |
| UC-18 & UC-24 | W reports; P disposition/follow-up; W verifies physical outcome separately; no fake stock mutation | E2E report->decision->execution->verification |
| Supplier case | Original commitment history, schedule/quantity exceptions and external communication; return/keep separate/replace/add workflow | Case timeline, actual fixture links and state changes |
| Inventory | STOCK vs COUNT cutoff/eligibility, UOM-safe variance, evidence/run/case history; no overwrite official ERP stock | DB/API and UI details, evidence checksum |
| KPI | Supplier and inventory analytical meaning, valid source denominators, approved configurable scorecard, maker/checker | Oracle results, policy lineage, dashboard and scorecard |
| Dashboard/UI | Per-role insight, named tables & plain labels, actual history/filter/order-date semantics, actionable priority/drilldown, shortcuts + workflow | Page route matrix, screenshot/evidence, browser tests |
| Integration | Scoped commit consistency, notifications relevant to all four roles, no broad broadcast; freshness/manual refresh and measured internal latency | Multi-session E2E and event/delivery evidence |
| Data and reports | Missing/0/null/conditional metrics distinct; audit, report filters/provenance/authorized export | Real data fixture, filters and report matching |
| QA | No early testing; Phase 09 all required backend PASSED, Phase 15 final full UJI/regression | Actual gate reports, exact revision, counts and logs |

## 10. Decision log — jangan disamakan dengan persetujuan stakeholder

| Item | Target dalam dokumen | Yang masih harus diperiksa / dikonfirmasi |
|---|---|---|
| Four role & provisioning | Management berizin mengadministrasikan akun; no separate Superadmin | Daftar akun, Pemilik kewenangan provisioning, SOP reset/disable, penanggung jawab; mapping legacy admin tanpa privilege escalation |
| UC-17 | Management distinct authorized verifier; W/P own domain requester | Hak personel nyata dan pemisahan tugas; SOP bidang data dan bukti |
| UC-18/24 | UC-18 report, UC-24 physical verification after disposition/execution | SOP warehouse dan syarat verifikasi/retur/karantina; kasus nyata dan pejabat berwenang |
| UC-20 | Return, separate keep, replacement/additional request variants | Ketentuan supplier vs PO/ERP, pihak otorisasi, sumber bukti; tidak menulis transaksi resmi |
| UC-23 | Management distinct maker/checker; no default official target | Bobot, target, definisi, periode berlaku, sumber dan persetujuan |
| FR-47/49 | Prioritas target Must Have untuk dashboard/notifikasi | Sinkronisasi prioritas di proposal (semula Should Have) oleh tim |
| Production | Reference WO read-only; FR-50 conditional coordination | Sumber WO/material, linkage, scope dan SOP; tidak otomatis mengimplementasikan MRP |
| Erasoft | System-of-record complementary boundary; file integration baseline | Modul yang dipakai/fit-gap hasil pemeriksaan actual mitra, sampel ekspor, format, capabilitas, otorisasi |
| Data/insight | KPI/stock/receipt/history inputs as approved; optional source omitted or unavailable | Tanggal pemesanan, location, stock movement, cost, return, defects, backlog, stock days, expected/actual dates and targets as available |
| Realtime | Reliable event after commit, refresh/freshness; no realtime claims | Ukur latency dan NFR actual; validasi stakeholder jika SLA diperlukan |
| Proposal | Update 23->24 UC, UC-18 split UC-24, four roles, diagram/RBAC/FR/NFR and captions | Tim menyelaraskan dokumen resmi setelah schema final; Tabel 4.1/4.2 dan kutipan 4.37 dari sumber asli |
| Release | UJI gates only | ACTUAL source, UAT, SOP, legal/operational approval, production readiness and stakeholder sign-off |

## 11. Dokumen / acuan untuk eksekusi

- Proposal_Capstone_Kelompok_42_REVISI-2.docx (proposal 23 UC; use case terakhir superseding menjadikan 24).
- Breakdown_Revisi_Proposal_SIRIS-2.pdf.
- Diagram Use Case SIRIS 24 UC dan fishbone terbaru yang diberikan dalam percakapan.
- Revisi notulensi evaluasi 21 Desember 2026: rekonsiliasi selisih stok dan ketepatan jadwal supplier; notifikasi lintas role; Purchasing komunikasi supplier; keputusan barang rusak; KPI supplier Management; dashboard; edit/missing data; header nama tabel; filter riwayat dan tanggal/kode barang.
- Repository aktual dan riwayat pengujian lama untuk baseline sumber, bukan bukti hasil sekarang.
- Dokumen master prompt versi 1.0 disupersede oleh file ini; visual/mockup lama hanya referensi tampilan yang harus disesuaikan dengan empat role dan 24 UC.

**Urutan eksekusi yang benar: 00 → 01 → 02 → 03 → 04 → 05 → 06 → 07 → 08 → 09 (seluruh backend PASSED) → 10 → 11 → 12 → 13 → 14 → 15 (seluruh sistem UJI PASSED).** Jika gate belum lulus, berhenti dan perbaiki pada gate terkait; jangan lanjut demi mengejar timeline. Jika scope wajib masih belum jelas, catat BLOCKED, bukan menutupnya dengan fitur dummy.

