# SIRIS — Laporan penutupan rilis

**Keputusan.** Kandidat UJI lokal siap untuk demo capstone dan pengajuan UAT. Persetujuan UAT belum dilakukan. ACTUAL dan produksi masih BLOCKED. Verifikasi berjalan pada salinan bersih dari working tree branch `feature/backend-logic-completion`, HEAD `c604941`, dengan index disposable tersendiri. Baseline branch `development` menunjuk ke HEAD yang sama. Pemeriksaan index asli dan pencatatan sumber kandidat adalah gate terpisah.

| Area keputusan | Status | Bukti dan batas |
|---|---|---|
| Technical verification UJI | PASSED | 16 UC browser, unit web/API, PostgreSQL opt-in, lifecycle, build dan restore lulus pada kandidat. PostgreSQL lokal 18.6. |
| Capstone demo readiness | PASSED | Rehearsal browser membangun dataset sintetis, menjalankan kedua domain dan memeriksa kontrol akses. |
| Stakeholder UAT readiness | PASSED | Alur demo, dataset dan lembar penerimaan siap diajukan untuk cakupan UJI. |
| UAT acceptance | NOT VERIFIED | Observer dan pihak berwenang belum memberikan hasil dan persetujuan. |
| ACTUAL integration readiness | BLOCKED | Sumber, grain, definisi fisik, basis perbandingan dan izin ACTUAL belum disahkan. |
| Production release readiness | BLOCKED | Credential gate, verifikasi target 16.6, preflight shared, operasional storage/restore, persetujuan dan publikasi belum lengkap. |

## Temuan yang diperbaiki

1. **Deadlock fixture cleanup.** Run opt-in pertama menghasilkan 81/82. PostgreSQL melaporkan deadlock pada `DROP TABLE` teardown fixture `evidence_cleanup_claims`. Schema klaim sudah terisolasi sejak Phase 11 untuk mencegah pembacaan klaim lintas storage, tetapi FK fixture masih menunjuk `public.warehouses` dan `public.import_batches` yang dipakai tes lain. Fixture sekarang menyalin ID parent ke tabel referensi lokal agar DDL teardown tidak mengambil lock pada parent bersama. Foreign key, database nyata, runtime role, dan assertion bisnis dipertahankan. Setelah perubahan, tiga run opt-in penuh masing-masing lulus 82/82. [Fixture cleanup](../../tests/integration/evidence-cleanup.postgres.test.ts)
2. **Integritas kandidat dan checker.** Empat belas tautan index asli menunjuk berkas untracked yang dibutuhkan kandidat. Satu path adalah proposal SQL yang pindah byte-identik. Checker kini membuat perbedaan antara candidate workspace dan index, menolak path credential sebelum read, dan memeriksa tautan terhadap set yang dipilih. Kedua mode hadir tanpa mengubah indeks asli. Workflow CI memakai branch proyek yang berlaku. [Laporan integritas](REPOSITORY_INTEGRITY_REPORT.md)
3. **Dokumentasi handoff.** Catatan kontrak API menyebut hasil browser UJI yang sudah terverifikasi. Endpoint, field, dan aturan domain mengikuti kontrak v1 yang ada. [Kontrak API](SIRIS_BACKEND_API_CONTRACT.md)

## Verifikasi aturan bisnis dan keamanan

- **Inbound dan impor.** Canonical assessment dipakai exception, notifikasi dan input metrik. Historic as_of memakai batas WIB. Browser menunjukkan 8 KG sebelum koreksi dan 10 KG setelahnya, serta OPEN 40/100 L. Ordinary mutations setelah FINAL ditolak. Tes PostgreSQL dua koneksi menguji receipt/commitment versus closing, state + audit + idempotency durable, revalidation, dan replay. Administrative closing hanya menjadi lifecycle dan proksi yang dilabeli. [Keterlacakan final](SIRIS_FINAL_REQUIREMENT_TRACEABILITY.md)
- **Inventory dan WO.** Browser menguji STOCK dengan system 10 dan available 7, COUNT nol versus NULL, pasangan eligible dan pair fingerprint, dan run immutable setelah revisi. −5/+5 KG memberi net 0, absolut 10 dan dua material variance; PCS terpisah. No eligible observations memberi unavailable, termasuk I-COVER tanpa declared population. WO memberi kebutuhan 30 PCS. [Bukti 16 UC](SIRIS_PHASE_11_ACCEPTANCE.md#verifikasi-browser-16-uc)
- **Evidence dan audit.** Browser menerima HTTP 202, melihat pending, menolak unduh dini, lalu menerima READY setelah retry dan memverifikasi file. Handler membaca resource secara scoped, mengecek ulang readiness/izin, dan memverifikasi file sebelum mengirim bytes. Tes mencakup denial lintas gudang, replay setelah izin dicabut, error mode, sesi dicabut, dan late response yang tidak ditampilkan. Audit lineage menghubungkan kedua batch dan mempertahankan UNKNOWN untuk asosiasi historis yang belum terbukti. [Tes browser](../../apps/web/tests/backend-v1.smoke.mjs) · [Kontrak evidence](SIRIS_BACKEND_API_CONTRACT.md#inventory-rekonsiliasi-dan-evidence)
- **Release security.** Pemeriksaan teredaksi pada kandidat tidak melaporkan pola rahasia. Bundel demo berisi manifest, sumber sintetis dan PNG hasil fixture. Credential gate tetap BLOCKED hingga pemilik memberi bukti pencabutan atau rotasi. Pengaturan keamanan deployment, kebijakan retensi dan pemindaian file perlu bukti lingkungan tujuannya. [Register keputusan](SIRIS_OPEN_DECISION_REGISTER.md)

## Target PostgreSQL dan hasil pengujian

GitHub Actions menetapkan `postgres:16.6`. Host arm64 menyediakan Postgres.app 18.6. PostgreSQL 16.6 dan container runtime tidak tersedia pada pemeriksaan lokal, sehingga 16.6 berstatus **NOT VERIFIED** dan perbandingan hasil lintas versi belum dapat dibuat. Pengujian 18.6 meliputi fresh install, upgrade lama dan checkpoint 018–023, rerun runner yang melewati ledger, serta rollback DDL dan journal saat migrasi fixture gagal sebelum retry. Mekanisme production downgrade belum menjadi bagian dari verifikasi ini. Restore diuji pada DB disposable kedua dengan filesystem privat. Tidak ada eksekusi migrasi pada shared database.

| Perintah pada salinan kandidat | Exit dan hasil |
|---|---|
| `npm ci --offline --no-audit --no-fund` | 0, 476 packages dari lockfile dan cache host. Ada peringatan deprecation dependency dan install script npm. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --reporter=dot` | 0, 681 lulus, 0 gagal, 0 skip. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --project web --reporter=dot` | 0, 278 lulus. Subset unit gabungan. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --project api --reporter=dot` | 0, 403 lulus. Subset unit gabungan. |
| `bash scripts/test-backend-release.sh opt-in` | Run awal 1 dengan 81 lulus dan satu fixture deadlock. Tiga run final exit 0, masing-masing 82 lulus, 0 gagal, 0 skip. Mencakup 12 opt-in migration tests. |
| `bash scripts/test-backend-release.sh frontend` | 0 dengan `SIRIS_BROWSER_BIN` ke Chrome sistem dan `SIRIS_UAT_EXPORT_DIR` ke folder baru. 16/16 UC, lima XLSX, golden cases, HTTP 202 retry hingga READY dan checksum unduhan cocok. |
| `bash scripts/test-backend-release.sh runtime` | 0, dua smoke proses lulus. Health/readiness, SIGTERM, shutdown, dan startup failure. |
| `bash scripts/test-backend-release.sh restore` | 0, satu tes target lulus, 13 di luar filter. Restore menelusuri tabel, PK/FK, hasil API, checksum file, lineage dan replay. |
| `npm run lint` | 0, 95 warning format Vue, 0 error. |
| `npm run typecheck`, `npm run build`, `git diff --check` | 0 masing-masing. |
| `python3 scripts/check_repository.py --workspace` | 0, kandidat workspace tanpa temuan. |
| `python3 scripts/check_repository.py --tracked` | 0 pada index disposable kandidat. Exit 1 dengan 15 temuan pada index asli karena perpindahan path dan berkas belum tracked. |

Pengukuran browser closure memakai 15 batch persisten, 112 inbound, 52 catatan WO dan satu run. Preview rekonsiliasi 7 ms, penyimpanan 10 ms, dan evidence HTTP 202 sampai READY 6.410 ms termasuk retry dan polling UI. Angka diukur pada loopback. Target NFR resmi belum tersedia.

## Penyerahan dan keputusan manusia

- Maintainer meninjau berkas release yang perlu dicatat pada Git asli dan menjalankan CI setelah persetujuan. Tidak ada commit, push, merge atau deployment dalam closure ini.
- Pemilik kredensial menutup bukti revocation dan rotation. Tim infrastruktur menyiapkan PostgreSQL 16.6 dan lingkungan produksi yang disetujui. Shared preflight membutuhkan izin tersendiri.
- Stakeholder meninjau matriks UC, mengeksekusi UAT, dan memberi keputusan atas sumber serta definisi bisnis. Baseline 29 FR dan 14 NFR masih SOURCE REQUIRED. OTD-R, OTD-C, S-LEAD, dan I-COVER mengikuti keterbatasan sumber yang telah dicatat.

[Panduan demo](SIRIS_CAPSTONE_DEMO_GUIDE.md) · [Buku arsitektur](SIRIS_ARCHITECTURE_DEFENSE.md) · [Checklist UAT](SIRIS_UAT_CHECKLIST.md) · [Register keputusan](SIRIS_OPEN_DECISION_REGISTER.md) · [State implementasi](SIRIS_IMPLEMENTATION_STATE.md)
