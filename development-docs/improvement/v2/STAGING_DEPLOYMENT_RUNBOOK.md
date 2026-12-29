# Runbook staging UJI

## Kandidat dan otorisasi

Promosikan kandidat dari `development` ke `staging` setelah gate dan persetujuan release. Cocokkan commit, fingerprint backend dan frontend, checksum lockfile, inventaris migrasi dan status working tree pada laporan gate. Gunakan allowlist artefak seperti `apps/web/dist`, `apps/api/dist`, paket kontrak, dependensi runtime, skrip migrasi dan seed, serta SQL. Arsip Mitra, kredensial lokal, database development, dan bukti privat tetap berada di lokasi berizin.

## Provisioning

1. Siapkan Node.js 22, PostgreSQL 16, Nginx dan sertifikat HTTPS untuk host tersendiri. Periksa port loopback PostgreSQL dan identitas DB `siris_staging_uji`. Nonaktifkan jalur jaringan publik ke PostgreSQL dan port API.
2. Buat owner migrator dan runtime login dengan password berbeda, tanpa superuser, hak membuat role/database, replication atau bypass RLS. Batasi CONNECT pada peran yang diizinkan. Beri schema owner hak DDL dan runtime hak usage pada schema publik. Atur default privileges owner untuk runtime DML pada tabel dan usage/select pada sequence. Cabut CREATE dari PUBLIC dan runtime. Migrasi menyesuaikan hak mutasi pada ledger, audit dan tabel immutable.
3. Isi environment job migrasi dari konfigurasi privat. Jangan ikut memasang URL migrator di service API. Isi origin HTTPS, nama database, lokasi storage privat dan flag yang tercantum pada matriks environment.
4. Jalankan build dengan `npm ci && npm run build` dari source kandidat. Jalankan preflight dan catat registry serta rencana perubahan.

```bash
bash deploy/staging-templates/preflight.sh
node scripts/migrate.mjs --staging-uji --check
```

5. Setelah snapshot dan backup diverifikasi serta persetujuan migrasi diterima, jalankan perintah berikut pada environment job. Simpan hasil audit dan jalankan preflight ulang. Kondisi target siap menunjukkan 38 diterapkan, 0 tertunda, dan runtime ditolak saat mencoba mengubah skema atau membaca ledger.

```bash
SIRIS_STAGING_MIGRATION_APPROVED=yes node scripts/migrate.mjs --staging-uji
node scripts/migrate.mjs --staging-uji --check
```

6. Muat referensi sintetis yang disetujui dan buat akun staging secara independen. Untuk satu akun per role, gunakan `node scripts/seed-uji-accounts.mjs --staging-uji` dengan `SIRIS_UJI_SEED_ENABLED=true` dan empat pasangan `SIRIS_UJI_<ROLE>_USERNAME` serta `SIRIS_UJI_<ROLE>_PASSWORD`. Seed memperbarui kata sandi pada username yang sudah terdaftar dengan role yang sama. Gunakan sebagai bootstrap terencana. Kelola perluasan akun dan grant melalui jalur Management berizin dan audit.
7. Siapkan storage bukti privat dengan ownership service `siris`. Terapkan template systemd dan Nginx. Tambahkan CIDR VPN/runner yang disetujui sebelum `deny all`. Lakukan `nginx -t` serta uji akses dari jaringan diizinkan dan jaringan ditolak. Jalankan start/restart hanya pada jendela deployment yang diotorisasi.

## Verifikasi setelah deployment

- Cocokkan TLS, origin HTTPS, header keamanan, cookie `Secure`, `HttpOnly` pada sesi, `SameSite=Strict`, dan penolakan CSRF/role/scope.
- Verifikasi `/health`, `/ready`, login empat role, navigasi, impor UJI, bukti privat, dan outcome lintas role.
- Uji monitoring 5xx, latensi, storage, PostgreSQL, antrian evidence dan delivery. Simpan status/correlation ID tanpa isi request, token atau data mitra.
- Catat bukti deployment dan UAT secara terpisah. Verifikasi lokal mencakup PG16 staging-equivalent dan empat sesi HTTPS melalui proxy loopback. Konfigurasi Nginx/systemd dan TLS host nyata harus diperiksa pada host staging.

- [Konfigurasi environment](ENVIRONMENT_CONFIGURATION_MATRIX.md)
- [Rollback](RELEASE_ROLLBACK_RUNBOOK.md)
- [Referensi pembatasan jaringan Nginx](https://nginx.org/en/docs/http/ngx_http_access_module.html)
