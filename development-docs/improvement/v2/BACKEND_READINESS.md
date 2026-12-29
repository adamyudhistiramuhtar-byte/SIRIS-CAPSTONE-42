# Kesiapan statis backend sebelum Gate 09

**`BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED`** untuk jalur backend UJI yang dicatat pada fase 00–08. Baseline Git `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`. Identitas worktree gate dicatat bersama ledger. Status ini membuka verifikasi dan remediasi Gate 09. [Ledger](PHASE_LEDGER.md) · [Kontrak untuk gate](BACKEND_API_FREEZE.md) · [Matriks lengkap](FULL_BACKEND_GATE_MATRIX.md)

Canonical 001–023 dan journal hash dipertahankan. Registry `readUjiV2Migrations` menyebut urutan 025–037 secara eksplisit, melewati kandidat 024 yang tidak diperlukan untuk rantai ini. `--uji-v2` hanya berlaku untuk database disposable loopback pada `NODE_ENV=test`. Preflight mengidentifikasi schema, legacy/mode dan role sebelum apply. Canonical role provisioning dilakukan sebelum menambah schema v2, agar grants draft tidak tertimpa broad grants sesudahnya. Legacy history tetap berada pada sumber lama. Kegagalan DDL membatalkan transaksi file tersebut; perbaikan deployment memakai forward repair dengan journal dan backup yang diperiksa. [Rencana migrasi](MIGRATION_CONTRACT_PLAN.md)

Gate 09 memperketat `--uji-v2` dengan URL eksplisit dari proses, port loopback eksplisit dan pola nama database tes disposable yang telah dipakai guard migrasi. Query parameter URL ditolak agar konfigurasi koneksi tidak mengalihkan target. Nama database efektif diperiksa sebelum DDL. Runner release lokal mengisi nilai tersebut untuk cluster sementara `siris_ci`.

Scope request, final SQL dan job dibatasi UJI. Empat role diaktifkan melalui matrix. Management perlu grant yang eksplisit untuk keputusan koreksi dan KPI maupun operasi admin. Undo perubahan domain tidak menghapus histori. Penyimpanan bukti privat, workflow case, outbox, replay dan idempotency harus diverifikasi dengan PostgreSQL serta API nyata pada gate. `.xls`, data ACTUAL, Erasoft fit-gap, SOP mitra, physical completion yang belum bersumber dan FR-50 bersyarat menunggu kontrak sah. Pasangan inventory yang belum aligned tetap `PENDING` atau unavailable sesuai status nyata.

Phase 08 melakukan pembacaan kode, SQL, dependensi, rute, kontrak dan diff. Pengujian, lint, typecheck, build, migrasi, seed, server, worker, browser dan evaluasi latency berstatus `NOT RUN` sebelum Gate 09. Frontend mengikuti hasil gate backend.

## Kandidat setelah penutupan statis lanjutan

Revisi kandidat pada `development` mencakup antrean dan PIC investigasi selisih, komunikasi supplier pada kasus kerusakan, batas verifikasi fisik dan penutupan retur, audit kegagalan setelah rollback, prioritas dashboard dan ringkasan WO. Jalur ini menggunakan schema kandidat 025–037. Hash scope backend 290 path `548b5ce5f43361c53ec393421d01a72524555d74428cef327c2c10a05dbdf958`.

Status perubahan lanjutan `IMPLEMENTED_NOT_TESTED`. Pemeriksaan pada revisi ini hanya inspeksi statis source, query, kontrak, dan `git diff --check`. Bukti percobaan Gate 09 tercatat pada revisi sebelumnya. Pembuktian operasi runtime dan acceptance wajib membutuhkan Gate 09 pada lingkungan UJI disposable. [Ledger](PHASE_LEDGER.md) · [Kontrak kandidat](BACKEND_API_FREEZE.md#adendum-penutupan-statis-backend)

## Handoff audit v2.0 terbaru

Audit memeriksa kembali implementasi 24 UC yang dirutekan, kontrak, dan riwayat setiap fase pada HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`. Gap histori inbound yang ditemukan ditutup dengan filter batch dan aktor sumber sebelum pagination serta proyeksi nama material. Worktree Phase 08 mencakup 290 path backend dengan SHA-256 `0a167a06df529640dadd0eca4eeab342789379fb9059b71341af6789805f769b`. Status handoff `BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED` untuk jalur UJI statis yang dipetakan. `git diff --check` berhasil. Test, build, lint, typecheck, migrasi dan runtime `NOT RUN` pada penutupan ini. [Traceability saat ini](TRACEABILITY_24_UC.md#kandidat-backend-pada-audit-phase-08) · [Matriks gate](FULL_BACKEND_GATE_MATRIX.md)
