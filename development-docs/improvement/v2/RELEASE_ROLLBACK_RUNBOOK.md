# Runbook rollback dan pemulihan rilis

1. Hentikan promosi, catat commit/digest rilis, waktu insiden, status database dan cakupan dampak. Batasi arus tulis sesuai dampak dan keputusan operator.
2. Cocokkan migrasi yang sudah diterapkan dengan kompatibilitas versi API sebelumnya. Bila kompatibel, aktifkan kembali artefak versi terdahulu melalui penggantian symlink rilis dan restart service. Verifikasi build dan runtime menunjuk kandidat yang sama.
3. Saat skema atau data tidak kompatibel, hentikan penulisan dan pilih perbaikan migrasi maju atau pemulihan ke database baru berdasarkan persetujuan operator. Simpan database terdampak untuk investigasi dan rekonsiliasi perubahan sejak titik backup.
4. Verifikasi checksum dump, konten TOC, backup direktori privat, dan konfigurasi role. Pulihkan dump yang asal-usulnya dipercaya melalui `pg_restore --exit-on-error --single-transaction` ke target kosong terisolasi. Gunakan tool PostgreSQL yang sesuai versi. Buat ulang role/ACL apabila drill memakai `--no-owner --no-acl`.
5. Cocokkan registry, checksum migrasi, struktur kolom, jumlah per tabel, integritas FK, akun, scope, audit, metadata evidence, jumlah file dan checksum. Uji penolakan akses yang tidak sah serta pemulihan sesi dan unduhan file UJI berizin.
6. Uji health, readiness, smoke API/browser empat role, lifecycle evidence dan observabilitas. Alihkan koneksi setelah operator menyetujui pemeriksaan. Simpan bukti, waktu cutover, dan daftar mutasi yang perlu direkonsiliasi.

Simpan backup harian dan pra-migrasi dengan akses tersendiri, enkripsi penyimpanan dan retensi teruji. Kaitkan dump PostgreSQL dengan snapshot bukti privat pada checkpoint konsisten.

- Verifikasi backup dan restore
- [Dokumentasi pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html)
