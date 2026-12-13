# Panduan Kontribusi — SIRIS-CAPSTONE-42

Repositori `SIRIS-CAPSTONE-42` adalah repositori resmi untuk seluruh pengembangan lanjutan SIRIS (Capstone Project Kelompok 42).

## Tata Kelola Branch

### Branch Permanen
Repositori ini menggunakan **tepat tiga branch permanen**:

| Branch | Fungsi |
| --- | --- |
| `development` | Branch default, pengembangan utama, dan integrasi |
| `staging` | Lingkungan pengujian dan UAT |
| `production` | Rilis stabil yang telah disetujui |

**Dilarang** membuat branch permanen tambahan.

### Branch Sementara (`feature/*`)
- Hanya namespace `feature/*` yang diizinkan untuk pekerjaan fitur/perbaikan.
- **Maksimal satu (1) branch `feature/*` aktif** pada satu waktu.
- Setiap branch `feature/*` wajib dibuat dari `development` terbaru.
- Kategori branch berikut **tidak diizinkan**: `main`, `master`, `develop`, `release/*`, `hotfix/*`, `fix/*`, `bugfix/*`, `prototype/*`, `test/*`, `docs/*`, `backup/*`.

## Alur Pull Request & Promosi

```text
feature/* ──▶ development ──▶ staging ──▶ production
```

1. **Dilarang push langsung** ke `development`, `staging`, maupun `production`. Seluruh perubahan wajib melalui Pull Request.
2. **Squash Merge**: Seluruh PR menggunakan metode *squash merge* (merge commit dan rebase merge dinonaktifkan).
3. **Penghapusan Branch Otomatis**: Head branch (`feature/*`) dihapus otomatis setelah PR di-merge.
4. **Syarat PR**:
   - Gunakan `.github/PULL_REQUEST_TEMPLATE.md` dan isi setiap bagian berdasarkan bukti aktual.
   - Seluruh percakapan/komentar review harus diselesaikan (*conversation resolution*).
   - Riwayat commit harus linear (*linear history*).
   - PR ke `staging` dan `production` memerlukan persetujuan reviewer yang berwenang apabila tersedia.

## Konvensi Commit

Gunakan format `type(scope): description` dengan `type`: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `build`, atau `ci`.

```text
feat(inbound): implement receiving import
fix(auth): correct warehouse permission check
test(import): cover duplicate submission
```

Cantumkan key Jira aktual apabila tersedia; jangan mengarang nomor atau URL tiket.

## Keamanan & Kualitas Kode

- Jangan pernah melakukan commit `.env`, kredensial, token API, kunci privat, atau data operasional mitra.
- Data simulasi diberi label **UJI** dan dipisahkan dari data **ACTUAL**.
- Jalankan `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test`, dan `npm run check:repo` sebelum mengajukan PR.
- Jangan mengarang hasil pengujian; laporkan hasil aktual atau status belum dijalankan beserta alasannya.
