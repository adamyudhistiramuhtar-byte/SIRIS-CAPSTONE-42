# Gate 09 backend UJI v2.0

**Phase 09 `BACKEND_PASSED` untuk UJI.** Kandidat final meluluskan gate lengkap pada Node 22.24.0/PostgreSQL 16.6, tanpa tes wajib gagal atau terlewat. Audit runtime mencatat nol temuan, dan residual tooling tercatat terpisah. API dan skema UJI dibekukan. [Keputusan dan bukti final](#keputusan-final-backend-uji) · [Laporan dependensi](DEPENDENCY_SECURITY_REPORT.md) · [Inventaris skema](ERD_CLASS_INVENTORY.md)

## Eksekusi awal di sandbox

**BLOCKED.** Sandbox menolak socket HTTP loopback dan pembuatan shared memory PostgreSQL. Hasil yang tersedia mencakup build, lint, typecheck, serta tes yang dapat berjalan di lingkungan tersebut. Gate memerlukan pelaksanaan API, PostgreSQL, migrasi, dan worker pada lingkungan disposable sebelum status `BACKEND_PASSED` dapat diberikan.

## Identitas kandidat

- Branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`. Kandidat fungsional `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf` dari 290 path. Kandidat keamanan `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` dari 291 path. Fingerprint baru mencakup `apps/web/package.json` karena pin test runner bersama. [Ledger](PHASE_LEDGER.md)
- Baseline 16 UC, 29 FR dan 14 NFR dipertahankan. Target tambahan UJI 24 UC, 50 FR, 20 NFR dan 14 BR mengikuti [traceability](TRACEABILITY_24_UC.md). Pemisahan ACTUAL dan UJI berlaku pada keputusan rilis.
- Gate fungsional yang terverifikasi menggunakan Node `22.24.0`, npm `10.9.9` dan seluruh binary PostgreSQL `16.6`. Binary yang sama tersedia untuk kandidat keamanan, sementara sandbox menolak bind loopback.

## Perubahan Gate 09

| Area | Perubahan |
| --- | --- |
| Administrasi Management | `apps/api/src/auth/account-access.ts` membaca grant dengan advisory lock administrasi dan lock akun yang sudah diambil transaksi. Ini sesuai dengan migrasi 029 yang mencabut `UPDATE` pada tabel grant. PostgreSQL memerlukan izin `UPDATE` untuk `SELECT ... FOR UPDATE`. Suite PostgreSQL menambah skenario bootstrap, provisioning, idempotent replay, penolakan self-grant, reset, disable, audit, dan pencabutan sesi. [Dokumentasi PostgreSQL SELECT](https://www.postgresql.org/docs/18/sql-select.html#SQL-SELECT) |
| Riwayat inbound UC-07 | `apps/api/src/modules/inbound/inbound-history.repository.ts` dan `inbound.routes.ts` mengembalikan tanggal order dan PO dari staging EXPECTED committed dalam scope yang benar. Tanggal kosong memiliki alasan eksplisit. Suite PostgreSQL menambah coverage tanggal eksplisit, tanggal kosong, dan filter. |
| Laporan FR-48 | `apps/api/src/modules/analytics/reports.routes.ts` menerima fingerprint preview opsional, mengembalikan 409 saat data preview berubah, dan mempertahankan ekspor dari snapshot tersimpan. Suite PostgreSQL memeriksa penolakan fingerprint berbeda dan kesamaan preview, snapshot dan ekspor JSON. [Kontrak kandidat](BACKEND_API_FREEZE.md) |
| Target migrasi v2 | `scripts/migrate.mjs` dan `scripts/migration-runner.mjs` membatasi target pada URL eksplisit, loopback, port eksplisit, nama disposable, dan database efektif yang sama. Guard tes memakai pola nama database yang sama. `scripts/test-backend-release.sh` mendaftarkan cleanup sebelum alokasi port. Suite v2 memeriksa target runtime dan migrasi sebelum membuat fixture. |

## Eksekusi dan hasil

| Perintah | Exit | Hasil aktual |
| --- | --- | --- |
| `npm run build:contracts` → `npm run typecheck --workspace=@siris/api` → `npm run build:api` | 0 | Ketiganya berhasil. |
| `npm exec -- eslint apps/api packages/contracts tests/integration` | 0 | Berhasil. |
| `node --check scripts/migrate.mjs`, `node --check scripts/migration-runner.mjs`, `bash -n scripts/test-backend-release.sh` | 0 | Pemeriksaan sintaks berhasil. |
| `npm exec -- vitest run --project api tests/integration/database/migration-guard.test.ts tests/integration/database/migration-sequence.test.ts` | 0 | 33 lulus, 0 gagal, 0 dilewati. Pemeriksaan guard dan urutan file berjalan tanpa PostgreSQL. |
| `npm exec -- vitest run --project api` | 1 | 406 lulus, 32 gagal dengan `listen EPERM` pada `127.0.0.1`, 64 dilewati karena konfigurasi tanpa DB. Jumlah 406 mencakup 33 tes guard/urutan di atas. |
| `bash scripts/test-backend-release.sh <suite>` untuk `regular`, `opt-in`, `restore`, `runtime`, `cleanup`, `v2` | Masing-masing 1 | Enam percobaan berhenti pada alokasi port loopback sebelum cluster dibuat. Tes PostgreSQL, HTTP runtime, dan preflight suite tersebut belum berjalan. |
| `initdb -D <direktori sementara>/pg -U postgres --auth=trust --no-locale -E UTF8` | 1 | Probe PostgreSQL independen berhenti saat `shmget` dengan `Operation not permitted`. |
| `git diff --check` | 0 | Berhasil. |

Tes Vitest lokal mengosongkan URL database dan menonaktifkan opt-in PostgreSQL. Runner release menyiapkan URL dan fixture UJI disposable jika alokasi port berhasil. Tidak terjadi eksekusi DDL, seed, restore, rollback, atau perubahan data ACTUAL selama gate ini. Latency aplikasi, delivery, dan benchmark NFR-04/19 belum terukur. Durasi Vitest 2,88 detik adalah durasi suite parsial.

### Bukti log lokal

File log berada di `/tmp` pada sesi ini. SHA-256 di bawah mencatat keluaran aktual tanpa kredensial.

| Log | SHA-256 |
| --- | --- |
| `siris-gate-build-final.log` | `49607ac9d122c40773ca9ccee9e6cfc55938895a82cc1ac93a9daea67f578a28` |
| `siris-gate-lint-final.log` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `siris-gate-migration-unit-final.log` | `7fc15f5d810c7057cdb00d8abf1236007e46a10f92ab737a1fd127539c308546` |
| `siris-gate-api-final.log` | `193df170f12072e30ae0c0f828341eb1f0bfbad627ff8e21529071c37c0913c7` |
| Enam `siris-gate-<suite>-final.log`, keluaran identik | `a57b675c9aab4b3ee9d469bdc9f905a6e1b2010d58576b7cc4b93f68c50f13dd` |
| Probe `siris-postgres-probe.uerDk2jA/init.log` | `d4e551e77a48cd6fc754b7c7e166d54adc03b353f693076600c1c7e3da62dbc4` |

## Cakupan acceptance UJI

| Matriks | UC dan persyaratan terkait | Bukti yang tersedia dan yang tertahan |
| --- | --- | --- |
| G01, G02, G12 | Lintas UC, FR-23/24, NFR-07–08/10/15/17 | Build, guard migrasi dan urutan file berhasil. Fresh/upgrade/replay/rerun/restore, bootstrap, lifecycle akun, HTTP health, runtime grants dan skenario negatif tetap BLOCKED. |
| G03, G04 | UC-01/02/03/04/06/07/09/10/16, FR-01–05/07/09–14/16/25–30/45–46 | Tes unit validator, adapter, inbound dan aturan cutoff dapat berjalan. Impor lima kind, rollback/replay, history filter, source lineage, inspeksi, WO dan API lintas scope membutuhkan runtime UJI. |
| G05 | UC-09/10/11/12/13/14, FR-13–20/22/43 | Tes unit rekonsiliasi dan evidence policy dapat berjalan. Run tersimpan, concurrency dan pairing, investigasi, integritas evidence dan unduhan scoped membutuhkan PostgreSQL/API. |
| G06 | UC-17, FR-31/32, NFR-11–14/17 | Kandidat tes review distinct, replay dan recompute tersedia. Approval/reject/cancel/race, provenance revisi, job dan persistensi menunggu eksekusi nyata. |
| G07, G08 | UC-18/19/20/21/22/24, FR-33–40 | Kandidat tes kerusakan, retur, verifikasi fisik dan rekomendasi tersedia. Transisi lintas role, kasus supplier, opsi disposisi, kuantitas/bukti, konkurensi dan histori memerlukan bukti Gate 09. |
| G09, G10 | UC-08/14/23, FR-08/22/41/42/44/47/48, NFR-16 | Tes unit metrik dapat berjalan. Policy maker/checker, score historis, dashboard empat role, kesesuaian preview/snapshot/ekspor dan filter lintas scope menunggu database/API. |
| G11 | UC-05/15, FR-06/21/49, NFR-18/19 | Tes unit notifikasi/audit dapat berjalan. Delivery setelah commit, rollback, retry, dedup, perubahan scope, inbox per penerima dan pengukuran latency membutuhkan API dan worker nyata. |

Pemetaan rinci 24 UC, FR-01–50, NFR-01–20, dan BR-01–14 berada pada [traceability](TRACEABILITY_24_UC.md) dan [matriks Gate 09](FULL_BACKEND_GATE_MATRIX.md). Matriks tersebut mencatat acceptance yang masih memerlukan bukti. FR-50 tetap bersyarat. NFR antarmuka dan UAT berada di gate sistem. Ekspor `.xls` mitra, format dan SOP ACTUAL, definisi indikator tambahan, capability Erasoft dan persetujuan mitra masih memerlukan sumber. [Daftar keputusan](DECISION_REGISTER.md)

Gate 09 dilanjutkan pada lingkungan dengan izin menjalankan socket loopback dan PostgreSQL disposable, termasuk versi CI untuk bukti kompatibilitas. Jalankan seluruh suite release dan lanjutkan coverage terhadap matriks wajib setelah runtime tersedia. Status kontrak masih kandidat. Phase 10 menunggu `BACKEND_PASSED` pada revisi yang diverifikasi.

## Percobaan lanjutan pada runner lokal

`scripts/test-backend-release.sh` sekarang menerima mode `gate` untuk menjalankan pemeriksaan backend dan seluruh suite release pada worktree yang sama. Identitas backend setelah perubahan runner adalah `50213593f492e1a1d8208b5b59a70aadfc210663fe8e432e61e51f637d62323c` dari 290 path pada HEAD yang sama. Hasil di atas tetap terikat pada identitas kandidat sebelumnya.

| Perintah | Exit | Hasil aktual |
| --- | --- | --- |
| `bash -n scripts/test-backend-release.sh` dan `git diff --check` | 0 | Berhasil. |
| `bash scripts/test-backend-release.sh gate` | 1 | Lint, build contracts, typecheck API dan build API berhasil. Preflight socket mengembalikan `EPERM` sebelum tes HTTP dan keenam suite release. Log `/tmp/siris-gate-resume.log`, SHA-256 `0c74f44b9dc9e36f7323f619ec7b415e6c5863daf1468c84c46325999eb0d0fc`. |
| `initdb -D <direktori sementara>/pg -U postgres --auth=trust --no-locale -E UTF8` | 1 | Probe terpisah kembali tertahan saat `shmget`. SHA-256 log `281ba66308835125749ef72443ace1d3f6b1245dae5e62b40be7888c798028e0`. |

Sesi lokal tidak memiliki Docker atau Podman yang tersedia untuk menjalankan worktree ini. Gate tetap `BLOCKED` hingga worktree dapat dieksekusi pada runner dengan HTTP loopback dan PostgreSQL disposable.

## Gate 09 setelah audit Phase 00–15

**`BLOCKED`** pada `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`. SHA-256 scope backend 290 path `6cdb550ccc7f998d1874240b5a514442aca51a56edf344fb0ace0b8baeb6bc81`. Kandidat ini memuat filter provenance histori dan tambahan skenario PostgreSQL untuk filter batch/aktor/cursor, komunikasi pada kasus kerusakan, dan pemisahan verifikasi serta penutupan retur. Lingkungan Node `24.21.0`, npm `11.19.0`, PostgreSQL Postgres.app `18.6`.

| Eksekusi | Exit | Hasil |
| --- | --- | --- |
| `bash scripts/test-backend-release.sh gate` | 1 | Lint, build contracts, typecheck API, dan build API berhasil. Preflight loopback gagal dengan `EPERM`, sehingga suite PostgreSQL disposable, migrasi, restore, lifecycle dan v2 belum dijalankan. |
| `npm exec -- vitest run --project api` dengan URL database kosong dan opt-in DB dinonaktifkan | 1 | 406 lulus, 32 gagal pada `listen EPERM` dan 64 dilewati dengan konfigurasi tanpa DB. |
| `npm exec -- vitest run --project api apps/api/src/tests/inbound-history.test.ts apps/api/src/tests/inbound-exception.test.ts apps/api/src/tests/reconciliation-engine.test.ts apps/api/src/tests/supplier-metrics.test.ts tests/integration/database/migration-guard.test.ts tests/integration/database/migration-sequence.test.ts` | 0 | 150 lulus di enam file. Termasuk dalam 406 tes yang lulus pada project API. |
| `initdb -D <direktori sementara>/pg -U postgres --auth=trust --no-locale -E UTF8` | 1 | Sandbox menolak `shmget`, sebelum PostgreSQL dapat membuat cluster. |
| `bash -n scripts/test-backend-release.sh` dan `git diff --check` | 0 | Berhasil. |

Log lokal dan SHA-256 dari eksekusi kandidat ini.

| Log di `/tmp` | SHA-256 |
| --- | --- |
| `siris-phase09-audit-gate.log` | `0c74f44b9dc9e36f7323f619ec7b415e6c5863daf1468c84c46325999eb0d0fc` |
| `siris-phase09-audit-api.log` | `f7291dfbe9039407238471cddc381e250ccad14b489422825bce8fff309f03cd` |
| `siris-phase09-audit-unit.log` | `d23929da32d3ad994f0704b2ef70536b7fb0236ce7959d62cb739ff7bfbd9c3d` |
| `siris-phase09-audit-pg.KAWMHWIF/init.log` | `233f7d31ab6eb27a0ac8ba153ebd6fa6507c7a18ec3223313f8da2d632c1a516` |

Regresi PostgreSQL tambahan, skenario wajib di matriks dan pengukuran NFR-04/19 menunggu runner UJI yang mengizinkan socket loopback dan PostgreSQL. Phase 10–15 masih menunggu hasil gate sesuai [audit fase](PHASE_LEDGER.md#audit-penyelesaian-phase-0015-v20).

## Gate 09 setelah penambahan cakupan delivery

**`BLOCKED`** pada `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, SHA-256 scope backend 290 path `c81b8bd05abff14291a7f8f0306f4f32cefb657672989dd203a949302d1ec522`. Pada kandidat ini `tests/integration/phase-v2.postgres.test.ts` menambah skenario commit stale tanpa outbox, pemulihan lease, persaingan dua worker, dedup, dead letter, status baca per penerima, dan notifikasi Production dari link WO. Skenario UC-17 menyiapkan pengukuran dari respons approval sampai inbox pertama teramati. Durasi observasi baru tersedia setelah suite PostgreSQL dapat berjalan.

| Perintah | Exit | Hasil aktual |
| --- | --- | --- |
| `bash scripts/test-backend-release.sh gate` | 1 | Lint, build contracts, typecheck API dan build API berhasil. Preflight `127.0.0.1` ditolak dengan `EPERM`. Suite release PostgreSQL dan HTTP belum berjalan. |
| `npm exec -- vitest run --project api` dengan URL database kosong dan opt-in DB dinonaktifkan | 1 | 406 lulus, 32 gagal dengan `listen EPERM`, dan 65 dilewati. Skenario delivery baru termasuk yang membutuhkan PostgreSQL. |
| `initdb -D <direktori sementara>/pg -U postgres --auth=trust --no-locale -E UTF8` | 1 | Sandbox kembali menolak `shmget` sebelum cluster terbentuk. |
| `git diff --check` | 0 | Berhasil. |

| Log di `/tmp` | SHA-256 |
| --- | --- |
| `siris-gate09-delivery-gate.log` | `0c74f44b9dc9e36f7323f619ec7b415e6c5863daf1468c84c46325999eb0d0fc` |
| `siris-gate09-delivery-api.log` | `3a9b8d1918672507d8111c16fcfe4af19096e537462d018ba5d781f81a7d4557` |
| `siris-gate09-delivery-pg.qdNYXpnZ/init.log` | `f41ba00283c22a08618027d1baf651c6ede1c2d18935806345300e4053e25ab7` |

Fase 10 memerlukan `BACKEND_PASSED` pada kandidat yang diverifikasi. Runner yang menjalankan worktree ini perlu mengizinkan PostgreSQL disposable dan HTTP loopback.

## Handoff eksekusi Phase 09 pada runner terotorisasi

HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643` pada `development`. Fingerprint kandidat keamanan `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` pada 291 path. SHA-256 `package-lock.json` `ce9a68e887c898f31aa0372fe2e4c9c14c271836ce50ee5dd6f8f1dbe724dec2`. Kandidat menggunakan Vitest 4.1.12 dan Zod 4.6.7.

Gunakan runner yang sama dengan gate fungsional terverifikasi. Perintah berikut memeriksa Node 22 dan seluruh binary PostgreSQL 16.6. [Rujukan CI](../../../.github/workflows/repository-checks.yml)

### Perintah terminal dan bukti yang perlu disimpan

Jalankan dari direktori repo di Terminal lokal atau runner CI terotorisasi dengan loopback `127.0.0.1`, shared memory PostgreSQL, dan akses registry npm. Gunakan akun OS non-root, direktori sementara yang dapat ditulis, Git, Bash, Python 3, `shasum`, Node/npm, serta `postgres`, `initdb`, `pg_ctl`, `psql`, `pg_dump` dan `pg_restore` dalam `PATH`. Instalasi PostgreSQL harus menyediakan ekstensi `uuid-ossp`. Jalankan `npm ci` dengan lockfile kandidat keamanan sebelum blok berikut. Salin worktree lengkap, termasuk berkas backend dan migrasi untracked, jika runner memakai checkout terpisah. Runner membuat database dan akun fixture UJI sendiri.

```bash
bash <<'SIRIS_GATE09'
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
umask 077
for tool in bash git python3 shasum node npm postgres initdb pg_ctl psql pg_dump pg_restore; do
  command -v "$tool" >/dev/null || { printf 'Tool belum tersedia: %s\n' "$tool" >&2; exit 2; }
done
test "$(id -u)" -ne 0 || { printf '%s\n' 'Gunakan akun OS non-root.' >&2; exit 2; }
git diff --check
head=$(git rev-parse HEAD)
branch=$(git branch --show-current)
lock=$(shasum -a 256 package-lock.json | awk '{print $1}')
fingerprint() {
  git ls-files -z --cached --others --exclude-standard -- \
  apps/api apps/web/package.json packages/contracts database scripts tests .github \
  package.json package-lock.json tsconfig.base.json vitest.config.ts eslint.config.js |
  python3 -c '
import hashlib, pathlib, sys
paths = sorted(set(sys.stdin.buffer.read().split(b"\0")) - {b""})
digest = hashlib.sha256()
for path in paths:
    entry = pathlib.Path(path.decode())
    content = hashlib.sha256(entry.read_bytes()).digest() if entry.is_file() else b"MISSING"
    digest.update(path + b"\0" + content + b"\n")
print(len(paths), digest.hexdigest())
'
}
scope=$(fingerprint)
if [[ "$branch" != development || "$head" != b245d69cd00e59d070c9dc13a27eb202a93b4643 ||
      "$lock" != ce9a68e887c898f31aa0372fe2e4c9c14c271836ce50ee5dd6f8f1dbe724dec2 ||
      "$scope" != '291 d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff' ]]; then
  printf 'Kandidat berbeda. Branch %s, HEAD %s, lockfile %s, scope %s\n' "$branch" "$head" "$lock" "$scope" >&2
  exit 2
fi
if [[ "${SIRIS_GATE09_REQUIRE_CI:-1}" == 1 ]]; then
  runtime_node=$(node -p 'process.versions.node')
  if [[ "$runtime_node" != 22.* ]]; then
    printf 'Node 22 diperlukan, tersedia %s.\n' "$runtime_node" >&2
    exit 2
  fi
  for pg_tool in postgres initdb pg_ctl psql pg_dump pg_restore; do
    pg_version=$("$pg_tool" --version | awk 'NR == 1 {print $3}')
    if [[ "$pg_version" != 16.6 ]]; then
      printf '%s 16.6 diperlukan, tersedia %s.\n' "$pg_tool" "$pg_version" >&2
      exit 2
    fi
  done
fi
log_dir=$(mktemp -d "${TMPDIR:-/tmp}/siris-gate09.XXXXXXXX")
{
  printf 'Branch %s\nHEAD %s\nLockfile SHA-256 %s\nBackend scope %s\n' "$branch" "$head" "$lock" "$scope"
  node --version
  npm --version
  for pg_tool in postgres initdb pg_ctl psql pg_dump pg_restore; do "$pg_tool" --version; done
  printf '%s\n' 'Command bash scripts/test-backend-release.sh gate' 'Command npm audit --json' 'Command npm audit --omit=dev --json'
} | tee "$log_dir/manifest.txt"
set +e
bash scripts/test-backend-release.sh gate 2>&1 | tee "$log_dir/gate.log"
statuses=("${PIPESTATUS[@]}")
npm audit --json >"$log_dir/audit-all.json" 2>"$log_dir/audit-all.stderr"
audit_all=$?
npm audit --omit=dev --json >"$log_dir/audit-runtime.json" 2>"$log_dir/audit-runtime.stderr"
audit_runtime=$?
set -e
final_scope=$(fingerprint)
final_head=$(git rev-parse HEAD)
final_branch=$(git branch --show-current)
{
  printf 'Gate exit code %s\nLog capture exit code %s\n' "${statuses[0]}" "${statuses[1]}"
  printf 'Audit exit code %s\nRuntime audit exit code %s\n' "$audit_all" "$audit_runtime"
  printf 'Final branch %s\nFinal HEAD %s\nFinal backend scope %s\n' "$final_branch" "$final_head" "$final_scope"
} | tee "$log_dir/exit.txt"
(cd "$log_dir" && shasum -a 256 manifest.txt gate.log exit.txt audit-{all,runtime}.{json,stderr} > sha256.txt)
printf 'Bukti Gate 09 %s\n' "$log_dir"
if (( statuses[1] != 0 )); then exit 2; fi
if [[ "$final_head" != "$head" || "$final_branch" != "$branch" || "$final_scope" != "$scope" ]]; then
  printf '%s\n' 'Kandidat berubah selama eksekusi. Ulangi seluruh gate pada kandidat yang sama.' >&2
  exit 2
fi
if (( statuses[0] != 0 )); then exit "${statuses[0]}"; fi
if (( audit_all != 0 || audit_runtime != 0 )); then
  printf '%s\n' 'Periksa laporan audit dan disposisi temuan. Gate fungsional tercatat terpisah.' >&2
  exit 3
fi
SIRIS_GATE09
```

Pemeriksaan versi CI aktif secara default. Untuk memastikan mode ini pada Terminal yang sebelumnya memakai override, jalankan `export SIRIS_GATE09_REQUIRE_CI=1` sebelum blok. Simpan direktori yang tercetak setelah `Bukti Gate 09`. Isinya mencakup manifest, log, kedua audit, exit code terpisah, fingerprint awal/akhir dan checksum. Periksa kedua profil `UJI_RESTORE_VERIFIED`, 13 skenario v2 dan suite khusus untuk tes opt-in. Exit `3` dari pembungkus berarti audit perlu ditinjau, termasuk jika registry gagal. Nilai ini terpisah dari exit gate fungsional. Input ACTUAL, persetujuan mitra dan rilis produksi tetap di luar bukti UJI. Phase 10 memerlukan otorisasi eksplisit. [Matriks Gate 09](FULL_BACKEND_GATE_MATRIX.md) · [Laporan keamanan](DEPENDENCY_SECURITY_REPORT.md)

## Gate 09 dari Terminal terotorisasi dan remediasi

Cuplikan `bash scripts/test-backend-release.sh gate` yang dikirim pengguna menunjukkan HTTP dan PostgreSQL berjalan pada worktree `development` sebelum remediasi. Versinya Node 24.21.0, npm 11.19.0 dan PostgreSQL 18.6. Cuplikan mencantumkan HEAD, status dan keluaran suite. Fingerprint manifest dan exit code agregat tidak terlihat pada cuplikan, sehingga hasil di bawah dicatat sebagai bukti run pengguna sebelum perubahan ini.

| Suite | Lulus | Gagal | Dilewati | Bukti dari Terminal |
| --- | ---: | ---: | ---: | --- |
| `regular` | 77 | 2 | 21 | Preview batch ACTUAL dan expiry commit gagal pada assertion status HTTP. |
| `opt-in` | 91 | 2 | 7 | Dua kegagalan yang sama. Suite migrasi lulus 17 tes. |
| `restore` | 1 | 0 | 13 | Satu skenario terpilih memulihkan fixture canonical, memvalidasi 89 PK/FK dan satu file evidence. |
| `runtime` | 2 | 0 | 0 | Health, readiness, shutdown worker dan skenario konfigurasi gagal berhasil. |
| `cleanup` | 2 | 0 | 0 | Kedua skenario cleanup evidence berhasil. |
| `v2` | 7 | 0 | 0 | Migrasi 025–037 apply dan rerun tanpa DDL baru. Skenario workflow v2 berhasil. |

Observasi fixture `restore` mencatat validasi impor 3,7–8,4 ms dan commit 2,2–7,1 ms. Satu observasi v2 mencatat 76 ms dari respons approval UC-17 sampai inbox terlihat pada polling tes. Angka tersebut berlaku untuk fixture dan run pengguna ini.

- `apps/api/src/modules/imports/domain-commit.ts` memeriksa state dan kedaluwarsa preview sebelum mencocokkan fingerprint. Preview `VALID` kedaluwarsa berakhir dengan `410 PREVIEW_EXPIRED`, termasuk saat fingerprint yang diajukan berasal dari revisi sebelumnya. Fingerprint yang berbeda pada preview aktif tetap menghasilkan `409 PREVIEW_CHANGED`. Regresi unit mencakup kedua fingerprint pada preview kedaluwarsa.
- `tests/integration/domain-commit.postgres.test.ts` mencocokkan `422 MODE_NOT_ENABLED` untuk pemilik batch ACTUAL yang masih berizin dengan kontrak PMD-05. Assertion `404 NOT_FOUND` dipertahankan setelah akses gudang pemilik dicabut, bersama penolakan replay commit. Assertion `410` di `import-preview.postgres.test.ts` tetap berlaku. [Keputusan PMD-05](../../SPRINT4_PM_DECISION_REGISTER_FINAL.md#pmd-05--uji-only-mode-enforcement)

| Verifikasi kandidat setelah remediasi | Exit | Hasil |
| --- | ---: | --- |
| `npm exec -- vitest run --project api apps/api/src/modules/imports/domain-commit.test.ts apps/api/src/modules/imports/import-staging.repository.test.ts apps/api/src/modules/imports/postgres-reference-snapshot.test.ts` | 0 | 31 lulus, 0 gagal, 0 dilewati. SHA-256 log `49d0c5d94fac17378aa68e7dfae308a840a85622d77bcb59fb56e7f7c97f6f33`. |
| `npm exec -- eslint apps/api packages/contracts tests/integration` | 0 | Lulus. SHA-256 log `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`. |
| `npm run build:contracts` → `npm run typecheck --workspace=@siris/api` → `npm run build:api` | 0 | Ketiganya lulus. SHA-256 log `49607ac9d122c40773ca9ccee9e6cfc55938895a82cc1ac93a9daea67f578a28`. |
| `git diff --check` | 0 | Lulus. |

## Rerun Terminal dan isolasi konfigurasi

Cuplikan rerun Terminal yang dikirim setelah perbaikan impor menunjukkan hasil berikut. Output fingerprint dan exit code agregat tidak disertakan. Keputusan eksekusi ini **FAIL** karena suite API memiliki enam kegagalan.

| Suite | Lulus | Gagal | Dilewati | Bukti dari Terminal |
| --- | ---: | ---: | ---: | --- |
| API | 398 | 6 | 0 | Satu file `auth.routes.test.ts` gagal. Pada cuplikan, login dengan origin fixture dan payload yang mengandung role tambahan mendapat `403` saat tes mengharapkan `400`. |
| `regular` | 79 | 0 | 21 | Suite preview impor dan commit domain lulus. |
| `opt-in` | 93 | 0 | 7 | Suite migrasi 17 tes lulus. Tes v2 dieksekusi di suite khusus. |
| `restore` | 1 | 0 | 13 | Pemulihan fixture canonical memverifikasi 89 PK/FK dan satu file evidence. |
| `runtime` | 2 | 0 | 0 | Lifecycle, health, readiness dan shutdown lulus. |
| `cleanup` | 2 | 0 | 0 | Kedua skenario cleanup lulus. |
| `v2` | 7 | 0 | 0 | Migrasi 025–037 lulus apply dan rerun tanpa DDL baru. |

Validasi impor pada fixture canonical tercatat 3,8–7,5 ms dan commit 2,1–6,7 ms. Respons approval UC-17 hingga notifikasi pertama teramati pada polling tes tercatat 75 ms. Hitungan preflight `regular` dan `opt-in` mencakup fixture negatif yang dibuat suite, misalnya perpindahan gudang cutoff pada tes rekonsiliasi dan event audit tanpa tautan valid. Preflight adalah diagnostik untuk data UJI di cluster sementara.

Pada runner sebelumnya, `ALLOWED_ORIGIN` ditetapkan setelah suite API. `auth.routes.test.ts` mengirim origin literal `http://localhost:5173`. Guard origin berjalan sebelum validasi payload, sehingga konfigurasi Terminal yang berbeda konsisten dengan `403` pada kueri login. Origin efektif saat run sebelumnya tidak tercatat. Runner kini menetapkan origin fixture, `NODE_ENV=test` dan prefix `/api/v1` sebelum semua suite. Loader API menghormati `DOTENV_CONFIG_PATH`; gate menunjuk ke `/dev/null` agar konfigurasi lokal tidak ikut dimuat. Assertion HTTP dan guard origin tetap berlaku.

Suite `v2` kini menyediakan database kosong `siris_test_restore_v2` di cluster terisolasi. Helper backup/restore membandingkan jumlah baris tabel workflow yang terisi, PK/FK, tautan audit dan file evidence. Tes memeriksa run stok historis, koreksi, kasus selisih, inbox WO, akses file privat dan replay approval pada database hasil restore.

| Verifikasi kandidat terbaru | Exit | Hasil |
| --- | ---: | --- |
| Vitest pada `env.test.ts`, `domain-commit.test.ts`, `import-staging.repository.test.ts`, dan `postgres-reference-snapshot.test.ts` | 0 | 37 lulus, 0 gagal dan 0 dilewati. |
| Pemeriksaan modul env dan middleware origin hasil build, tanpa socket | 0 | File dotenv fixture digunakan saat dipilih. Origin UJI diterima dan origin asing ditolak. |
| `npm exec -- eslint apps/api packages/contracts tests/integration` | 0 | Lulus. |
| `npm run build:contracts` → `npm run typecheck --workspace=@siris/api` → `npm run build:api` | 0 | Ketiganya lulus. |
| `bash -n scripts/test-backend-release.sh` dan `git diff --check` | 0 | Keduanya lulus. |

## Gate lokal lulus

Perintah `bash scripts/test-backend-release.sh gate` selesai dengan exit `0` pada 29 Desember 2026 pukul 01:15 WIB. Log lengkap diperiksa dari `/tmp/siris-phase09.OcM9tD`, SHA-256 `895a36fb14da34800335695e5b2d4c3b429e021546ceef75eeca98ebdf140e90`. Perintah Terminal tidak mencatat versi atau fingerprint sebelum run. Identitas kandidat dicocokkan dengan worktree setelah run. Lingkungan lokal yang diperiksa menggunakan Node `24.21.0`, npm `11.19.0` dan PostgreSQL Postgres.app `18.6`, yaitu versi lokal yang dilaporkan pada eksekusi sebelumnya.

| Suite | Lulus | Gagal | Dilewati | Bukti |
| --- | ---: | ---: | ---: | --- |
| API | 404 | 0 | 0 | 38 berkas, termasuk seluruh tujuh tes route autentikasi. |
| `regular` | 79 | 0 | 21 | 14 tes migrasi opt-in dan 7 tes v2 dijalankan pada suite terpisah. |
| `opt-in` | 93 | 0 | 7 | Seluruh 17 tes migrasi lulus, mencakup upgrade legacy 018–023, rollback DDL/journal, replay, rerun dan grants runtime. |
| `restore` | 1 | 0 | 13 | Filter memilih skenario restore. Tes lain di berkas yang sama dijalankan pada suite integrasi. Restore canonical memverifikasi 89 PK/FK dan satu file evidence. |
| `runtime` | 2 | 0 | 0 | Health/readiness, shutdown worker dan penolakan konfigurasi startup yang salah. |
| `cleanup` | 2 | 0 | 0 | Kedua skenario cleanup evidence lulus. |
| `v2` | 7 | 0 | 0 | Apply 025–037 dan rerun no-op. Restore v2 memverifikasi 242 PK/FK, isi 16 tabel terpilih dan dua file evidence. |

Lint, build contracts, typecheck API dan build API selesai tanpa kegagalan, sesuai exit agregat runner. Observasi UJI yang tercatat mencakup validasi impor 3,1–7,0 ms, commit 1,7–6,2 ms, preview rekonsiliasi 5,2 ms, dua permintaan rekonsiliasi bersamaan 7,3 ms, dua unggahan bukti bersamaan 28,9 ms, serta 73 ms dari respons approval UC-17 sampai inbox teramati melalui polling tes. Nilai ini berlaku untuk fixture dan runner tersebut.

Sesudah eksekusi ini, lima skenario integrasi ditambahkan di `tests/integration/phase-v2.postgres.test.ts`. Dua skenario G06 menguji penolakan dan pembatalan koreksi beserta fakta sumber yang dipertahankan. Tiga skenario G07/G08 menguji perubahan versi sebelum pelaksanaan, opsi `SEPARATE_STORAGE`, `REPLACEMENT`, `ADDITION`, dan penutupan setelah verifikasi tanpa retur, termasuk overdelivery pada `REPLACEMENT`. Dua skenario yang sudah ada memperoleh assertion ekspor CSV scoped G10 dan pencabutan akses inbox sesudah delivery G11. ESLint berkas tersebut dan `git diff --check` lulus. Vitest mengenali 12 skenario dalam mode daftar. HTTP, PostgreSQL dan restore pada kandidat tes baru masih menunggu eksekusi. [Matriks bukti](FULL_BACKEND_GATE_MATRIX.md#bukti-lokal-dan-penutupan)

## Rerun v2 dan penutupan gap

Cuplikan Terminal pukul 01:32 WIB menunjukkan `bash scripts/test-backend-release.sh v2` **lulus 12 dari 12**, tanpa gagal atau skip. Migrasi canonical dan 025–037 berhasil dipasang lalu dijalankan ulang tanpa DDL baru. Restore v2 kembali memverifikasi 242 PK/FK dan dua file evidence. Notifikasi UC-17 teramati dalam 73 ms. Bukti ini mencakup lima skenario baru dan assertion CSV serta pencabutan akses inbox pada kandidat `a4505cbd8bb13e64fd00fb08a008e88a6519ee4c8c04e1d71195af7aaef1196a` yang dicocokkan setelah run. Cuplikan tidak menyertakan file log, exit agregat atau versi toolchain untuk run v2 tersebut.

Dry-run FR-29/30 dijalankan lokal dengan `node scripts/import-source-dry-run.mjs <fixture.json> <mapping.json>` pada lima baris sintetis. Exit `0` menghasilkan satu supplier cocok, satu ambigu, satu tidak cocok, satu identifier invalid dan satu baris invalid. Fixture di luar mode UJI ditolak dengan exit `1`. Perbandingan hash input dan daftar file sebelum/sesudah membuktikan dry-run tidak mengubah sumber atau membuat file. Keluaran hanya memuat agregat dan pesan umum.

Kandidat setelah rerun menambah pengujian perlindungan administrator terakhir G02, filter janji/penerimaan melewati tengah malam WIB G04, serta periode KPI berdampingan, penolakan periode overlap, stale/replay dan pembacaan versi historis G09. Perubahan terbatas pada suite v2. ESLint, daftar Vitest dengan 13 skenario dan `git diff --check` lulus. Tes tambahan perlu dijalankan pada gate penuh. Toolchain lokal yang tersedia adalah Node `24.21.0` dan PostgreSQL `18.6`. Gunakan Node 22 dan PostgreSQL 16.6 pada runner terotorisasi untuk mencatat bukti kompatibilitas dan hasil pada fingerprint kandidat yang sama. [Perintah dengan manifest](#handoff-eksekusi-phase-09-pada-runner-terotorisasi)

## Pembekuan kandidat untuk gate penuh

Kandidat dibekukan untuk eksekusi pada branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, fingerprint 290 path `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf`. SHA-256 lockfile `abf9a9f4ed1ec3711a2cb69cbe0d36b41e99c32213a1350ff817b95f6df7ee4c`. Frontend dan source backend dipertahankan pada worktree ini. Pemeriksaan ulang mencocokkan indeks G01–G12 dan UC-01–24 dengan matriks dan traceability.

| Pemeriksaan ulang | Exit | Hasil |
| --- | ---: | --- |
| `npm exec -- eslint apps/api packages/contracts tests/integration` | 0 | Lulus. |
| `npm run build:contracts` → `npm run typecheck --workspace=@siris/api` → `npm run build:api` | 0 | Ketiganya lulus. |
| `npm exec -- vitest list --project api tests/integration/phase-v2.postgres.test.ts` dengan flag v2, URL database kosong dan dotenv kosong | 0 | 13 skenario terdaftar. |
| `git diff --check` dan `bash -n` pada blok handoff | 0 | Lulus. |
| Preflight blok handoff dalam mode CI | 2 | `Node 22 diperlukan, tersedia 24.21.0.` Pemeriksaan terpisah menemukan PostgreSQL 18.6. Gate runtime belum dijalankan pada kandidat beku. |

Pemeriksaan ini mendahului eksekusi pada Terminal dengan toolchain CI. Handoff membandingkan fingerprint sebelum dan sesudah eksekusi, menyimpan exit code serta hash log, dan mendeteksi perubahan kandidat selama gate. [Gate fungsional](#gate-fungsional-node-22-dan-postgresql-166)

## Gate fungsional Node 22 dan PostgreSQL 16.6

Artefak `siris-gate09.rSZdfD76` diperiksa dengan `shasum -a 256 -c sha256.txt`. Manifest dan exit file mencatat branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, fingerprint awal dan akhir identik `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf`, dan lockfile `abf9a9f4ed1ec3711a2cb69cbe0d36b41e99c32213a1350ff817b95f6df7ee4c`. Node 22.24.0, npm 10.9.9 dan enam binary PostgreSQL 16.6 tercatat. Perintah `bash scripts/test-backend-release.sh gate` dan pencatatan log masing-masing keluar dengan **exit `0`**.

| Artefak | SHA-256 terverifikasi |
| --- | --- |
| `manifest.txt` | `534d941c88b41cae1b3f1e1df14745ee3ae85be3a667b7f242ff623316680a0f` |
| `gate.log` | `4ecf595ec5138ac4c72c295a174671ff5528e5b9a42422dce0b85a508b884aaa` |
| `exit.txt` | `de6d83033c222fc66c56e325fa8b78b60d512783d853452bee433a47dee86d33` |

| Suite | Lulus | Gagal | Dilewati oleh invokasi |
| --- | ---: | ---: | ---: |
| API | 404 | 0 | 0 |
| `regular` | 79 | 0 | 27 |
| `opt-in` | 93 | 0 | 13 |
| `restore` | 1 | 0 | 13 |
| `runtime` | 2 | 0 | 0 |
| `cleanup` | 2 | 0 | 0 |
| `v2` | 13 | 0 | 0 |

Sebanyak 14 tes migrasi yang dilewati oleh `regular` berjalan di `opt-in`, yang mencatat 17 tes migrasi lulus. Seluruh 13 tes v2 yang dilewati oleh `regular` dan `opt-in` berjalan di suite `v2`. Sebanyak 13 tes domain-commit yang disaring dari invokasi `restore` berjalan dalam suite integrasi. Dengan demikian tidak ada tes wajib yang gagal atau tersisa dalam kelompok skip tersebut. Tes v2 mencakup perlindungan administrator terakhir, batas tengah malam WIB, kebijakan KPI dua periode, replay, RBAC dan pengiriman notifikasi. Cakupan 24 UC, G01–G12 dan pengecualian sumber eksternal dirujuk dalam matriks. [Bukti acceptance](FULL_BACKEND_GATE_MATRIX.md#hasil-fungsional-terverifikasi-dan-gate-keamanan)

Restore canonical memverifikasi 89 PK/FK dan satu file bukti. Restore v2 memverifikasi 242 PK/FK dan dua file bukti. Migrasi 001–023 serta 025–037 dipasang lalu diulang tanpa DDL baru pada kelompok uji terkait. Log `opt-in` mencakup upgrade legacy dan rollback DDL/journal yang diuji. Pada fixture UJI, validasi impor tercatat 3,6–8,0 ms, commit 2,6–6,8 ms, dan inbox UC-17 teramati 76 ms setelah respons approval. Angka tersebut merupakan hasil observasi fixture.

## Kandidat keamanan dan gate ulang

Kandidat fungsional disalin ke arsip privat terpisah. Perubahan dependensi menutup advisory Zod, cross-spawn, ws, Vitest/mocker dan menghapus Tinypool dari dependency tree. Default port tetap melalui validasi Zod v4. Lockfile baru diverifikasi dengan `npm ci --offline` pada Node 22.24.0. Lint, typecheck dan build lulus, serta 373 tes API tanpa listener lulus.

Percobaan awal gate penuh pada kandidat keamanan dengan Node 22.24.0/PostgreSQL 16.6 berhenti di preflight HTTP karena sandbox mengembalikan `EPERM` pada `127.0.0.1`. Perintah keluar `1` sebelum suite runtime berjalan. Percobaan kedua audit gagal mencapai registry dengan `ENOTFOUND`. Hasil Terminal pada bagian berikut menyelesaikan dua kendala eksekusi tersebut. [Laporan keamanan](DEPENDENCY_SECURITY_REPORT.md)

## Keputusan final backend UJI

**`BACKEND_PASSED`** pada branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, fingerprint awal dan akhir yang sama `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` dari 291 path dan lockfile `ce9a68e887c898f31aa0372fe2e4c9c14c271836ce50ee5dd6f8f1dbe724dec2`. Kandidat worktree cocok dengan manifest. Node `22.24.0`, npm `10.9.9` dan semua binary PostgreSQL `16.6`. Keputusan hanya berlaku untuk backend UJI pada fingerprint tersebut.

Artefak dari `/var/folders/_k/s8vkbc854njbz2_yb17x3dxr0000gn/T/siris-gate09.PQqMU5UK` diverifikasi dengan `shasum -a 256 -c sha256.txt`. Ketujuh berkas lulus pemeriksaan. `bash scripts/test-backend-release.sh gate` dan log capture keluar dengan kode `0`. `npm audit --json` keluar `1`, dan `npm audit --omit=dev --json` keluar `0`.

| Artefak | SHA-256 terverifikasi |
| --- | --- |
| `manifest.txt` | `61520074264f060c54638680d93e815ac3fb7c3f9b1b514e55e4639008b3e4c8` |
| `gate.log` | `ee015d146d9fa5db46aee7c912f2d3018a4391ab7b24a8f2c69723a932221da7` |
| `exit.txt` | `ae9f6d67ddffce304e10184fd1349b09be744739492de8096b95c4a7b0fb0a13` |
| `audit-all.json` | `0ee9a54967e66284cb0e23c36a9242c1417559e3b6d1ace8b8dc1f66f3e45f0d` |
| `audit-runtime.json` | `fc99b5da8d6e6e3923bd74320703521bf04967d5aa17d2fdb3914b859e913594` |
| Kedua berkas stderr audit kosong | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |

| Suite | Lulus | Gagal | Skip pada invokasi |
| --- | ---: | ---: | ---: |
| API | 404 | 0 | 0 |
| `regular` | 79 | 0 | 27 |
| `opt-in` | 93 | 0 | 13 |
| `restore` | 1 | 0 | 13 |
| `runtime` | 2 | 0 | 0 |
| `cleanup` | 2 | 0 | 0 |
| `v2` | 13 | 0 | 0 |

Empat belas tes migrasi di `regular` dipenuhi oleh kelompok 17 tes migrasi yang lulus di `opt-in`. Tiga belas tes v2 yang dilewati oleh kedua suite integrasi seluruhnya lulus di `v2`. Tiga belas tes domain-commit yang disaring dari `restore` lulus di `regular` dan `opt-in`. Gate mencatat lint, build contracts, typecheck serta build API lulus. **Nol gagal dan nol skip wajib yang tersisa.** Bukti G01–G12 mencakup 24 UC dengan scope FR/NFR/BR backend yang berlaku. [Matriks final G01–G12](FULL_BACKEND_GATE_MATRIX.md#acceptance-final-pada-kandidat-keamanan)

Restore canonical memeriksa 89 PK/FK dan satu file evidence. Restore v2 memeriksa 242 PK/FK dan dua file evidence. Log mencatat pemasangan canonical dan v2, rerun tanpa DDL baru, serta rollback DDL/journal pada suite migrasi opt-in. Validasi impor 4,1–8,1 ms, commit 2,5–7,5 ms, preview rekonsiliasi 6,2 ms, dua POST rekonsiliasi bersamaan 9,5 ms, dan dua unggahan bukti bersamaan 30,2 ms. Inbox UC-17 teramati dalam **77 ms**. Pengukuran ini berlaku untuk fixture UJI.

Audit runtime memuat `vulnerabilities: {}` dan `metadata.vulnerabilities.total = 0`, dengan nol pada setiap severity. Audit penuh memuat 2 high/13 moderate, seluruhnya tooling dev/CI. Disposisi risiko tidak memperluas penerimaan ke lingkungan lain. Tidak ada perubahan kandidat setelah gate ini. [Klasifikasi temuan dan threshold](DEPENDENCY_SECURITY_REPORT.md#audit-registry-final-dan-disposisi-risiko)

Freeze API dan DDL UJI dicatat dalam manifest kontrak dan inventaris skema. ACTUAL, UAT stakeholder, dan deployment produksi tetap belum disahkan. **Berhenti pada Phase 09.** Phase 10 memerlukan otorisasi eksplisit. [Freeze API](BACKEND_API_FREEZE.md) · [Inventaris ERD dan class diagram](ERD_CLASS_INVENTORY.md)

## Keputusan Phase 09R

**`BACKEND_PASSED` untuk UJI.** Kandidat `development` pada HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643` lulus dengan fingerprint worktree awal dan akhir `4c4169accafa736bc6991f411b5c50e8772a40f7db8756f4c464a11c147c03bc` dari 294 path. Freeze sebelumnya `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` dari 291 path. Lockfile `ce9a68e887c898f31aa0372fe2e4c9c14c271836ce50ee5dd6f8f1dbe724dec2` sama dengan Phase 09. Node 22.24.0, npm 10.9.9, serta `postgres`, `initdb`, `pg_ctl`, `psql`, `pg_dump`, `pg_restore` versi 16.6 tercatat. Kandidat mencakup perubahan uncommitted. [Ledger Phase 09R](PHASE_09R_LEDGER.md)

| Perintah | Exit | Hasil |
| --- | ---: | --- |
| `bash scripts/test-backend-release.sh gate` | 0 | Backend lint, build contracts, typecheck API, build API, dan seluruh suite release lulus. |
| `npm audit --fetch-retries=0 --fetch-timeout=30000 --json` | 1 | 2 high dan 13 moderate, semua tooling dev/CI dan sama dengan disposisi Phase 09. |
| `npm audit --fetch-retries=0 --fetch-timeout=30000 --omit=dev --json` | 0 | Semua severity nol. |
| `CI=true bash /private/tmp/siris-phase09r.GfWg3abL/verify-restore-catalog.sh restore` | 0 | Suite restore existing dengan reporter verbose. 89 PK/FK dan satu file bukti. |
| `CI=true bash /private/tmp/siris-phase09r.GfWg3abL/verify-restore-catalog.sh v2` | 0 | Suite v2 existing dengan reporter verbose dan query katalog. 246 PK/FK dan empat file bukti dipulihkan. Katalog mencatat 66 PK, 180 FK, 49 unique constraints dan 217 checks. |
| `node scripts/import-source-dry-run.mjs <uji.json> <mapping.json>` | 0 | Lima baris sintetis, hitungan dan redaksi sesuai oracle FR-29/30. |
| `node scripts/import-source-dry-run.mjs <actual.json> <mapping.json>` | 1 | Penolakan mode sesuai oracle. Kedua dry-run mempertahankan hash fixture dan mapping. |

Konfigurasi release menetapkan dotenv ke `/dev/null` dengan database dan storage yang dibuat runner. Gate penuh memanggil ESLint untuk `apps/api packages/contracts tests/integration`, build contracts, `npm run typecheck --workspace=@siris/api`, build API, lalu Vitest project API dan suite di bawah. Migrasi canonical dan v2 direrun untuk memeriksa jurnal dan idempotensi. Upgrade dari canonical/legacy dan upgrade data bukti v2 dari 037 ke 038, serta rollback DDL/journal, diverifikasi di opt-in. Rerun verbose memakai salinan privat runner dengan path proyek tetap, reporter verbose dan dua query katalog baca-saja; kandidat backend yang diuji sama.

| Suite | Lulus | Gagal | Skip pada invokasi |
| --- | ---: | ---: | ---: |
| API | 404 | 0 | 0 |
| regular | 79 | 0 | 29 |
| opt-in | 93 | 0 | 15 |
| restore | 1 | 0 | 13 |
| runtime | 2 | 0 | 0 |
| cleanup | 2 | 0 | 0 |
| v2 | 15 | 0 | 0 |

Empat belas tes migrasi yang difilter dari regular termasuk dalam 17 tes migrasi di opt-in. Seluruh 15 skenario v2 berjalan pada suite v2. Tiga belas tes yang difilter dari invokasi restore berjalan di suite integrasi. **Nol kegagalan dan nol skip wajib tersisa.** Restore v2 membandingkan struktur constraint dan jumlah baris dengan sumber, memverifikasi bytes berkas privat, membaca workflow dari API pada database hasil restore dan memeriksa replay. Notifikasi setelah approval UC-17 teramati dalam 77 ms pada fixture rerun verbose. [G01–G12](FULL_BACKEND_GATE_MATRIX.md#regresi-phase-09r)

Bukti privat tersimpan di `/private/tmp/siris-phase09r.GfWg3abL/run2`. Ketujuh artefak utama lulus pemeriksaan `shasum -a 256 -c sha256.txt`. Wrapper mencatat status audit penuh melalui exit agregat 3. Gate backend dan audit runtime masing-masing exit 0. Percobaan awal disimpan terpisah di `run1` dengan exit gate 1. Berkas asli manifest Phase 09 disalin ke direktori privat sebelum pembaruan. [Disposisi audit](DEPENDENCY_SECURITY_REPORT.md#audit-phase-09r)

| Artefak | SHA-256 |
| --- | --- |
| `manifest.txt` | `7a7b43b723ef6a2e41c0f7f4f8c213b13fa9c68f5055f90463b074bed35e5be9` |
| `backend-paths.sha256` | `df97d1b25499779fd188fb6a276eaaf0c29cc8c1421841237600a75bffb34f53` |
| `gate.log` | `7172f53befc831bf2f27a7b631c333d58d4a383ded0fbde17592e29a397fb483` |
| `exit.txt` | `f61455d3fc3b2c090423266d9a8d3ec5cf1a56b5d0a3c0b33d8818566871beaa` |
| `audit-all.json` | `f1558d8ff3828b0d537326c290d2d3b3c4c62ccae2e96514d83eacde7aea000a` |
| `audit-runtime.json` | `fc99b5da8d6e6e3923bd74320703521bf04967d5aa17d2fdb3914b859e913594` |
| `restore-verbose.log` | `db7ac3c4a845d2a1db6568767c192e2c43eac171b4a5830afc70b14deb53cc12` |
| `v2-verbose.log` | `9b4774f1cd9c1f5f984a27b07f94cb580c1d435b0bda656992eeb07bc26aaec8` |
| `fr29-30-uji.json.log` | `b497eceec95e7df2c0ecb79aa36b05b919894ad3ca8601d647ec8cc781ac45e6` |
| `fr29-30-actual.json.log` | `26056717c4cc9000290d4575519eb461afe3f622f96584df446989f690ad0ddc` |

Kedua gap wajib Phase 12 tertutup di backend. Kontrak dan skema UJI dibekukan pada fingerprint Phase 09R. Phase 12 dapat diotorisasi kembali untuk menghubungkan frontend ke route baru. [Freeze Phase 09R](BACKEND_API_FREEZE.md#freeze-final-phase-09r)

## Keputusan Phase 09R2

**`BACKEND_PASSED` untuk UJI.** Branch `development` pada HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`. Kandidat worktree, termasuk perubahan uncommitted, memiliki fingerprint awal dan akhir `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682` dari 298 path. Freeze Phase 09R memakai `4c4169accafa736bc6991f411b5c50e8772a40f7db8756f4c464a11c147c03bc` dari 294 path. Lockfile tetap `ce9a68e887c898f31aa0372fe2e4c9c14c271836ce50ee5dd6f8f1dbe724dec2`. [Ledger Phase 09R2](PHASE_09R2_LEDGER.md) · [Manifest per path](backend-paths.sha256)

Node 22.24.0, npm 10.9.9, dan seluruh alat PostgreSQL 16.6 dijalankan melalui handoff terminal. Gate mengisolasi dotenv dengan `/dev/null`, PostgreSQL loopback disposable, private storage sementara dan role runtime non-superuser. Restore serta pemeriksaan katalog diulang melalui salinan privat runner yang mengaktifkan reporter verbose dan query baca-saja. Pengujian frontend **NOT RUN**.

| Perintah | Exit | Hasil |
| --- | ---: | --- |
| `bash scripts/test-backend-release.sh gate` | 0 | Backend ESLint, build contracts, API typecheck dan build API. Tes API, integrasi PostgreSQL, runtime lifecycle, pemulihan dan preflight selesai. |
| `npm audit --fetch-retries=0 --fetch-timeout=30000 --json` | 1 | Dua high dan 13 moderate pada tooling dev/CI. Daftar advisory dan node identik dengan Phase 09R. |
| `npm audit --fetch-retries=0 --fetch-timeout=30000 --omit=dev --json` | 0 | Nol temuan runtime. |
| `CI=true bash /private/tmp/siris-phase09r2.wjkodxnc/verify-restore-catalog.sh restore` | 0 | Restore canonical, 89 PK/FK dan satu berkas bukti. |
| `CI=true bash /private/tmp/siris-phase09r2.wjkodxnc/verify-restore-catalog.sh v2` | 0 | Seluruh 16 skenario terulang. Restore 246 PK/FK dan lima berkas bukti. Katalog 66 tabel, dua view, 617 kolom, 66 PK, 180 FK, 49 unique dan 218 checks. Kedua check yang terdampak 039 valid. |
| `node scripts/import-source-dry-run.mjs <uji.json> <mapping.json>` | 0 | Lima baris sintetis untuk FR-29/30. Supplier cocok, tidak cocok dan ambigu masing-masing satu, satu identifier invalid dan satu baris invalid. Hash input dan mapping tetap sama. |
| `node scripts/import-source-dry-run.mjs <actual.json> <mapping.json>` | 1 | Penolakan ACTUAL sesuai oracle. Hash input dan mapping tetap sama. |

| Suite gate utama | Lulus | Gagal | Skip per invokasi |
| --- | ---: | ---: | ---: |
| API | 404 | 0 | 0 |
| regular | 79 | 0 | 30 |
| opt-in | 93 | 0 | 16 |
| restore | 1 | 0 | 13 |
| runtime | 2 | 0 | 0 |
| cleanup | 2 | 0 | 0 |
| v2 | 16 | 0 | 0 |
| **Total eksekusi sukses** | **597** | **0** | **0 skip wajib** |

Regular menyaring 14 skenario migrasi opt-in dan 16 skenario v2. Opt-in menjalankan 17 tes migrasi, termasuk upgrade 038→039, dan menyaring suite v2 yang berjalan terpisah. Tiga belas skenario yang disaring dari restore sudah berjalan pada suite integrasi. Empat preflight PostgreSQL dijalankan setelah setiap profil release. Rerun catalog/restore menambah bukti terpisah dari hitungan gate utama. [Pemetaan G01–G12](FULL_BACKEND_GATE_MATRIX.md#regresi-phase-09r2)

Percobaan awal `run1` gagal pada oracle penerima notifikasi karena fixture reset menambah satu akun Warehouse pada gudang tes yang sama. Perubahan role fixture menjadi Production mengisolasi penerima tanpa mengubah kode workflow. Gate penuh terulang pada `run2`. Wrapper memberi exit gabungan `3` karena audit dev/CI. Gate dan audit runtime masing-masing keluar `0`. [Disposisi dependensi](DEPENDENCY_SECURITY_REPORT.md#audit-phase-09r2)

Bukti privat berada di `/private/tmp/siris-phase09r2.wjkodxnc/run2`. Salinan kontrak, skema dan manifest Phase 09R tersimpan di direktori induk privat. Ketujuh file dalam `sha256.txt` diverifikasi. Hash tambahan tersedia di bawah. [Freeze Phase 09R2](BACKEND_API_FREEZE.md#freeze-final-phase-09r2)

| Artefak | SHA-256 |
| --- | --- |
| `manifest.txt` | `7d3dfeaf62c2f7ae411500d202bd27998f3ee2d47bad630418d14b07c054ecff` |
| `gate.log` | `15384974e24fc115de74e977c09c048f672205c85164f5827e1cf15b493bb07b` |
| `exit.txt` | `cb49a3a2d8567f24d7c39f20daaf045d622adc399da3aa3841ab71e77fc66b74` |
| `audit-all.json` | `f1558d8ff3828b0d537326c290d2d3b3c4c62ccae2e96514d83eacde7aea000a` |
| `audit-runtime.json` | `fc99b5da8d6e6e3923bd74320703521bf04967d5aa17d2fdb3914b859e913594` |
| `backend-paths.sha256` | `a1b793793e8c3d9e78385705ea9f3b5750e6fa12588501283352d6196ec5048d` |
| `restore-verbose.log` | `3813e697dd93cd7619919004d41c8debd66559d0edf9002e8d621878f580063a` |
| `v2-verbose.log` | `2ce2bb64545fb5b17262a640f1bff6ef001b2d12a993f211f827f2f8e4c90b45` |
| `fr29-30-uji.log` | `b497eceec95e7df2c0ecb79aa36b05b919894ad3ca8601d647ec8cc781ac45e6` |
| `fr29-30-actual.log` | `26056717c4cc9000290d4575519eb461afe3f622f96584df446989f690ad0ddc` |
