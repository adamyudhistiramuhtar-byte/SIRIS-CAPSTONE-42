# Phase 09 · Keamanan dependensi

**Keamanan backend UJI memenuhi acceptance Phase 09.** Kandidat final meluluskan gate lengkap dan audit runtime mencatat nol temuan. Audit penuh menyisakan temuan di tooling pengembangan/CI yang dicatat sebagai risiko residual di luar runtime backend UJI. [Bukti final](BACKEND_GATE_REPORT.md#keputusan-final-backend-uji)

## Bukti awal

- Kandidat awal `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, fingerprint 290 path `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf`. Manifest, log, exit code dan checksum dari `siris-gate09.rSZdfD76` cocok. Salinan privat dari seluruh scope yang difingerprint tersedia lokal di `/tmp/siris09-functional.Om3AXaub/frozen-backend.tar.gz`, SHA-256 `2b1bd6a08e4ac4cef84fb45e3afc736d3cefa976f6ad18f85cca60ea94bd5a14`. Artefak gate asli dipertahankan.
- Ringkasan audit pengguna mencatat **21 temuan**, termasuk 3 critical dan 4 high. Debug log lokal npm untuk `npm audit` dan `npm audit --omit=dev` pada pukul 02:11 WIB diperiksa. Keduanya berakhir dengan exit `1`. Log pertama memuat 14 entri advisory registry langsung, termasuk satu entri Vitest dan satu entri mocker untuk GHSA yang sama. Log kedua memuat satu advisory Zod. Ringkasan agregat npm dan daftar entri registry langsung memakai unit hitung yang berbeda.
- SHA-256 log agregat awal `ac63cec5afa40f3abc8d4b585628c3cb1fab6030de8eeb296910985f46faf3cc`. SHA-256 log omit-dev awal `3dcd322f8994140261bf774a653939bec217d600921a4e3696c0d4a5a287f70d`. Log mentah tersimpan di cache npm pengguna dan tidak disalin ke repo.

## Triage dan perubahan

| Paket dan jalur | Cakupan | Keputusan |
| --- | --- | --- |
| Zod 3.25.76 → 4.6.7, langsung dari `@siris/api` | Runtime backend. Validasi koleksi tidak tepercaya dapat menghabiskan memori pada versi terdampak. Seluruh impor aplikasi menggunakan ekspor Zod v4 dari `zod`. | Pin 4.6.7. Advisory menetapkan 4.6.6 sebagai versi perbaikan pertama dan mencakup Zod 3. Batas byte yang sudah ada membantu membatasi input dan tetap dipertahankan. [Advisory Zod](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) · [Panduan migrasi](https://zod.dev/v4/changelog) |
| Tinypool 1.1.1 melalui Vitest 3.2.7 | Worker test di workstation dan CI. Dua advisory critical membutuhkan kondisi prototype pollution pada proses yang menjalankan worker. Pipeline memproses kode PR dan menjalankan Vitest. | Vitest 4.1.12 menghapus jalur Tinypool dari lockfile dan instalasi. Sebelum promosi, 373 tes backend tanpa listener dijalankan dengan versi ini dalam instalasi terisolasi. [Advisory opsi worker](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3) · [Advisory opsi run](https://github.com/advisories/GHSA-85c8-ppgw-ccpr) |
| Vitest dan `@vitest/mocker` 3.2.7 → 4.1.12 | Test tooling bersama API/web dan CI. Advisory mocker berdampak pada dev server yang mengekspos jalur terkait. Workflow memakai `vitest run`. | Versi 4.1.12 selaras di root/API/web, termasuk runner dan mocker. Pembaruan di `apps/web/package.json` hanya pin test runner. Vite tetap di 6.4.6 dan aplikasi frontend tidak diubah. [Advisory redirect](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) · [Advisory mock registration](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) · [Advisory Windows](https://github.com/advisories/GHSA-xp26-3454-mjgp) |
| cross-spawn 7.0.6 → 7.1.2 melalui ESLint | Lint lokal dan CI. Temuan critical/high terkait pemrosesan command di Windows. CI terinspeksi berjalan di Ubuntu. | Lockfile diperbarui dalam rentang ESLint `^7.0.6`, dengan dependency dan kontrak engine yang sama. Lint pada Node 22 lulus. [Advisory batch](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) · [Advisory argumen](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) · [Advisory command](https://github.com/advisories/GHSA-w3gc-668g-rf8f) |
| ws 8.22.2 → 8.23.1 melalui jsdom | Lingkungan tes frontend. Advisory high relevan jika proses terhubung ke peer WebSocket yang tidak tepercaya. | Refresh lockfile dalam rentang jsdom `^8.18.0`. Resolve diverifikasi. Eksekusi suite frontend berada di fase yang terpisah. [Advisory ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) |
| parse5 7.3.0 melalui jsdom 26.1.0 | Parser HTML di lingkungan tes frontend dan CI. Input HTML tidak tepercaya dapat menghentikan proses tes. `npm ls --omit=dev` tidak memasukkannya. | **Residual pengujian frontend.** Perbaikan 8.1.1 di luar rentang jsdom `^7.2.1`. Evaluasi versi jsdom yang mendukung parser baru dan verifikasi suite terkait sebelum mengubah dependensi. [Advisory parse5](https://github.com/advisories/GHSA-wp8c-jm64-5g84) |
| glob 13.0.7 melalui js-beautify dan minimatch 9.0.9/10.2.6 melalui toolchain lint dan tes | Build/typecheck/lint, frontend test utilities dan CI. Dampaknya bergantung pada pola yang diproses dan cara matcher dipakai. Minimatch 3.1.5 di ESLint berada di luar dua rentang yang tercatat. | **Residual pengembangan/CI.** Evaluasi upgrade parent dalam cakupan terpisah, dengan glob 14.0.6 dan minimatch 11.0.8 sebagai batas perbaikan advisory yang dilaporkan. [Advisory glob](https://github.com/advisories/GHSA-qxr8-q827-836c) · [Advisory minimatch amplifikasi](https://github.com/advisories/GHSA-g3hv-75wg-m249) · [Advisory minimatch escape](https://github.com/advisories/GHSA-c859-jr93-m5j4) |

Gunakan runner terisolasi untuk pekerjaan PR dengan akses minimum. Workflow saat ini meminta izin `contents: read` dan checkout tidak mempertahankan kredensial. Kedua pengaturan itu mengurangi dampak untuk token repo, sementara file, proses lain, artefak, dan lingkungan job yang dapat diakses masih merupakan permukaan risiko. Pengoperasian runner dengan kredensial produksi atau penggunaan Vitest API/UI pada jaringan bersama tidak tercakup dalam verifikasi ini. [Konfigurasi CI](../../../.github/workflows/repository-checks.yml)

## Pemeriksaan kontrak dan batas Zod

- `app.ts` tetap memakai batas JSON dan URL-encoded 10 MB. Unggahan import tetap memakai batas file/total terkonfigurasi dan metadata multipart 16 KiB. Unggahan evidence tetap satu file, maksimal 5 MiB. Batas request dan parser format tetap sama.
- Koleksi yang ditinjau mencakup warning impor dan koreksi, ID bukti, komponen dan kategori KPI, kode populasi stok, cutoff metrik, array assignment gudang, serta baris fixture impor. Tuple cursor dan parsing administratif, inbound, resolusi, inventory, audit, laporan dan notifikasi tetap memakai validasi di boundary yang sama. Perubahan dependensi mengaktifkan jalur Zod v4, termasuk perilaku koleksi yang diperbaiki upstream. Tidak ada migrasi ke subpath `zod/v3`.
- Satu adaptasi sumber memakai `.prefault('3001')` agar default `PORT` tetap melalui regex, konversi dan batas angka. Pemeriksaan kontrak bersama menemukan paket `@siris/contracts` tidak bergantung pada Zod. Tidak ada perubahan DTO, schema database, rule authority atau perubahan endpoint untuk remediasi ini. Perilaku HTTP, event dan transaksi pada versi validator baru perlu bukti gate runtime.

## Verifikasi kandidat keamanan

Branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, fingerprint **291 path** `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff`. Scope menambah `apps/web/package.json` karena pin test runner bersama. SHA-256 lockfile `ce9a68e887c898f31aa0372fe2e4c9c14c271836ce50ee5dd6f8f1dbe724dec2`.

| Pemeriksaan | Hasil |
| --- | --- |
| `npm ci --offline --ignore-scripts --no-audit --no-fund` dengan cache lokal dan Node 22.24.0/npm 10.9.9 | Exit 0. Tarball berasal dari cache registry dan versi/integrity terkunci. Modul Sharp 0.35.5 berhasil dimuat. |
| `npm explain` dan `npm ls --all`, serta `npm ls --omit=dev` untuk paket terdampak | Jalur dependency dicocokkan sebelum dan sesudah perubahan. Zod 4.6.7 satu-satunya paket dalam daftar triage yang masih termasuk graph runtime. Cross-spawn 7.1.2, Vitest/mocker 4.1.12, ws 8.23.1, dan ketiadaan Tinypool terverifikasi. |
| Perbandingan semver terhadap 14 entri registry dari audit lama | Empat entri masih cocok dengan versi terpasang, yaitu dua minimatch, satu glob dan satu parse5. Semuanya dev. Sepuluh entri lain tidak cocok lagi. Ini pencocokan advisory yang diketahui pada lockfile, dengan cakupan berbeda dari audit registry terbaru. |
| `npm audit --json` dan `npm audit --omit=dev --json` | Sebelum dan sesudah perubahan, request registry dari sandbox gagal dengan `ENOTFOUND` dan exit 1. Tidak ada hasil pemindaian registry baru. |
| Verifikasi backend dengan Node 22.24.0 | Lint, build contracts, typecheck dan build API lulus. 373/373 tes tanpa listener lulus di 31 berkas. Vitest mencantumkan 13 skenario integrasi v2. |
| `bash scripts/test-backend-release.sh gate` dengan Node 22.24.0 dan PostgreSQL 16.6 | Exit 1 pada preflight `listen EPERM` sebelum suite HTTP/PG. Log `/tmp/siris09-security-gate.RNH6dCWS`, SHA-256 `0c74f44b9dc9e36f7323f619ec7b415e6c5863daf1468c84c46325999eb0d0fc`. |

## Audit registry final dan disposisi risiko

Artefak `siris-gate09.PQqMU5UK` dicocokkan dengan checksum dan fingerprint final. Kedua dokumen JSON berformat audit v2, memiliki `metadata.vulnerabilities`, tidak memiliki objek `error`, dan stderr kosong.

| Audit | Exit | Critical | High | Moderate | Low/Info | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `npm audit --json` | 1 | 0 | 2 | 13 | 0 | 15 |
| `npm audit --omit=dev --json` | 0 | 0 | 0 | 0 | 0 | 0 |

`audit-runtime.json` juga memiliki objek `vulnerabilities: {}`. Kedua argv dari debug log npm cocok dengan manifest dan tidak memakai flag `--audit-level`. Pemeriksaan konfigurasi npm 10.9.9 pada sesi verifikasi memberi `audit-level=null` tanpa override environment yang terdeteksi. Artefak gate tidak menyimpan nilai config efektif dari sesi Terminal historis. Kesimpulan nol temuan runtime berasal dari kedua bagian JSON, terlepas dari threshold exit. [Perilaku threshold npm audit](https://docs.npmjs.com/cli/v10/commands/npm-audit/#audit-level)

Dua entri high adalah `parse5` dan induknya `jsdom` untuk satu advisory. Tiga belas entri moderate terdiri atas rantai `glob`/`minimatch` dan propagasi melalui `@vue/test-utils`, `js-beautify`, `editorconfig`, `vue-tsc`, `@vue/language-core`, `typescript-eslint`, serta paket ESLint TypeScript terkait. Akar temuan langsung yang tersisa adalah satu GHSA parse5, satu GHSA glob, dan dua GHSA minimatch. Seluruh node yang dilaporkan berstatus dev di lockfile. `npm ls --omit=dev` tidak menemukan paket terdampak dalam graf runtime. [Advisory parse5](https://github.com/advisories/GHSA-wp8c-jm64-5g84) · [Advisory glob](https://github.com/advisories/GHSA-qxr8-q827-836c) · [Advisory minimatch amplifikasi](https://github.com/advisories/GHSA-g3hv-75wg-m249) · [Advisory minimatch escape](https://github.com/advisories/GHSA-c859-jr93-m5j4)

Disposisi teknis untuk **UJI backend** adalah mencatat dan menunda remediasi residual tooling. Scope ini memakai fixture lokal dan pola pemilihan berkas dari test runner dan konfigurasi repo. Backend HTTP tidak memakai parser jsdom atau memakai input request sebagai pola tooling. Risiko pada frontend test tooling, workload CI yang memproses kontribusi tidak tepercaya, dan skenario baru yang memasukkan HTML atau pola eksternal tetap berlaku. Runner CI menggunakan token repo baca-saja dan checkout tanpa menyimpan kredensial. Maintainer dapat menilai upgrade parent lint/tes pada perubahan tooling terkait dan menguji ulang sebelum memperluas scope. Keputusan ini hanya berlaku untuk acceptance teknis backend UJI dan tidak menyatakan persetujuan risiko produksi dari pemilik proyek. [Konfigurasi CI](../../../.github/workflows/repository-checks.yml)

Kandidat keamanan dapat diterima untuk backend UJI. Tidak ada perubahan kode, manifest atau lockfile pada penutupan ini. ACTUAL, UAT mitra, dan deployment produksi tetap belum disahkan. [Keputusan Gate 09](BACKEND_GATE_REPORT.md#keputusan-final-backend-uji)

## Audit Phase 09R

Lockfile sama dengan Phase 09. `npm audit --omit=dev` mencatat nol temuan. Audit penuh kembali memberi 2 high dan 13 moderate. Keempat advisory akar sama, dan setiap node yang dilaporkan diverifikasi berstatus dev di lockfile. Disposisi UJI backend Phase 09 berlaku pada rerun ini. [Exit dan hash audit](BACKEND_GATE_REPORT.md#keputusan-phase-09r)

## Audit Phase 09R2

Lockfile dan kedua hasil audit JSON identik dengan Phase 09R. Audit runtime keluar `0` dengan nol temuan. Audit penuh keluar `1` dengan 2 high dan 13 moderate. Semua node yang terdaftar berstatus `dev` di lockfile. Disposisi residual tooling Phase 09 tetap terbatas pada backend UJI. [Perintah, exit dan hash](BACKEND_GATE_REPORT.md#keputusan-phase-09r2)
