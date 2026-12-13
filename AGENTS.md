# AGENTS.md — Panduan Agen AI (SIRIS-CAPSTONE-42)

## Konteks Proyek

SIRIS adalah aplikasi pendamping Erasoft untuk Warehouse PT Harina Chemicals Industry oleh Capstone Project Kelompok 42 menggunakan metodologi Evolutionary Prototyping (Vue 3, Node.js/Express, PostgreSQL, TypeScript, monorepo npm workspaces).

Pertahankan baseline **16 use case, 29 FR, dan 14 NFR**, serta pisahkan secara tegas data **ACTUAL** dan **UJI**.

## Aturan Wajib Agen AI

1. **Periksa Status Git**: Selalu jalankan `git status` dan periksa branch aktif sebelum memodifikasi berkas apa pun.
2. **Baseline Integrasi**: Gunakan `development` sebagai baseline integrasi utama.
3. **Patuhi Tata Kelola Branch**:
   - Branch permanen hanya `development`, `staging`, dan `production`.
   - Branch fitur sementara hanya `feature/*` (maksimal 1 branch aktif pada satu waktu) dan dibuat dari `development`.
   - Dilarang membuat branch backup, branch sementara non-standar (`fix/*`, `docs/*`, `test/*`, `hotfix/*`, `main`, `develop`, dll.), atau branch permanen tambahan.
4. **Larangan Mutasi Legacy**: Jangan pernah menjalankan `git push` ke remote `legacy`. Jangan memigrasikan perubahan baru dari repositori `legacy` tanpa otorisasi eksplisit dari pengguna.
5. **Larangan Force-Push**: Jangan pernah menjalankan `git push --force` atau `git push --force-with-lease` ke branch bersama/permanen.
6. **Keamanan & Rahasia**: Jangan pernah mengekspos, mencetak, atau melakukan commit kredensial, token, password, kunci privat, atau isi `.env`.
7. **Jaga Arsitektur Aplikasi**: Pertahankan arsitektur aplikasi yang ada (`apps/api`, `apps/web`, `packages/contracts`, `database/`).
8. **Fokus Perubahan**: Hindari modifikasi di luar ruang lingkup tugas (*unrelated modifications*).
9. **Verifikasi Sebelum Merge**: Jalankan pengujian, typecheck, lint, dan build yang relevan sebelum merekomendasikan merge. Laporkan hasil aktual tanpa mengarang status lulus.
10. **Transparansi Perubahan**: Jelaskan setiap modifikasi signifikan beserta berkas yang terdampak dan alasannya.
