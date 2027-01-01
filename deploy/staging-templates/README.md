# Template staging UJI SIRIS

Template menggunakan Node.js 22, PostgreSQL 16, API loopback, dan Nginx HTTPS. Batasi jaringan staging ke CIDR VPN dan runner yang disetujui sebelum mengaktifkan login. Verifikasi alamat sumber yang dilihat Nginx jika menggunakan ingress tambahan.

Buat database kosong `siris_staging_uji` serta role migrator dan runtime dengan kredensial unik khusus staging. Masukkan rahasia melalui konfigurasi privat. Berikan URL migrator hanya kepada job migrasi. Berikan akses tulis ke storage bukti hanya kepada service API.

Jalankan `bash deploy/staging-templates/preflight.sh --plan` dengan build API dan environment job yang sudah terisi. Setelah backup terverifikasi dan perubahan diotorisasi, jalankan `node scripts/migrate.mjs --staging-uji` dengan `SIRIS_STAGING_MIGRATION_APPROVED=yes`. Hasil awal untuk database baru harus menunjukkan 38 migrasi. Hasil `bash deploy/staging-templates/preflight.sh` setelah migrasi harus menunjukkan 38 diterapkan dan 0 tertunda.

Gunakan [runbook deployment](../../development-docs/improvement/v2/STAGING_DEPLOYMENT_RUNBOOK.md) dan [runbook rollback](../../development-docs/improvement/v2/RELEASE_ROLLBACK_RUNBOOK.md). Promosikan kode, build, migrasi, serta fixture sintetis yang relevan. Buat akun staging dengan kredensial independen. Persetujuan host, TLS, deployment, dan UAT dicatat pada tahap staging.
