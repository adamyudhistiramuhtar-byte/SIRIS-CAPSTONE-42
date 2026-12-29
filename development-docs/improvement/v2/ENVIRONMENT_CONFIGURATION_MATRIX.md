# Konfigurasi environment dan pemisahan akses

| Environment | Database dan akun | Runtime, deployment dan akses |
| --- | --- | --- |
| Development UJI | `siris_test_demo_mitra`, akun runtime non-superuser, 16 akun aplikasi lokal | `NODE_ENV=development`, file `.env.demo-local`, `ALLOWED_ORIGIN` lokal, login UJI aktif, storage bukti privat. |
| Development ACTUAL archive | `siris_dev_mitra_actual`, operator PostgreSQL berizin | Schema arsip `mitra`. Kredensial arsip privat dan akses baca terbatas. Koneksi runtime UJI ditolak. API operasional ACTUAL belum diotorisasi. |
| CI / final gate | Cluster PostgreSQL 16 disposable dan database sintetis `siris_ci` atau nama tes yang lolos guard | Node 22, `NODE_ENV=test`, `DOTENV_CONFIG_PATH=/dev/null`, storage sementara, akun login sintetis lokal. |
| Staging UJI | `siris_staging_uji`, role schema dan runtime berbeda, akun UJI dibuat ulang dengan kredensial baru | `NODE_ENV=production`, `SIRIS_DEPLOYMENT_ENV=staging`, `SIRIS_STAGING_DATABASE` cocok dengan URL, `SIRIS_UJI_AUTH_ENABLED=true`, `SIRIS_SESSION_COOKIE_SECURE=true`, origin HTTPS, akses jaringan terbatas. |
| Production ACTUAL | Database dan akun resmi terpisah setelah otorisasi | `NODE_ENV=production`, profil staging tidak diisi, login UJI dimatikan, HTTPS dan backup wajib. Rencana aktivasi ACTUAL memerlukan persetujuan rilis serta pemilik sumber. |

`DATABASE_URL` disediakan melalui secret store untuk service runtime. `DATABASE_MIGRATION_URL` dan `SIRIS_STAGING_MIGRATION_APPROVED` khusus job migrasi. `SIRIS_UJI_SEED_ENABLED` dan variabel username/password khusus job provisioning dan dilepas sesudah digunakan. `PRIVATE_STORAGE_ROOT` harus di luar web root. Simpan file privat dengan mode 0600 dan direktori privat dengan mode 0700. Audit build, log dan artefak sebelum release. Git tracking folder Mitra tercatat nol pada working tree dan ref lokal yang diperiksa.

- [Template staging](../../../deploy/staging-templates/env.staging.example)
- [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
