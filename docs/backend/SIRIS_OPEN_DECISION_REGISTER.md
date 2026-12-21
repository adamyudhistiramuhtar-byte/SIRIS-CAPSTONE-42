# Register keputusan terbuka SIRIS

Status merujuk pada lingkup penerimaan yang terdampak. Bukti workbook, hasil tes teknis, dan catatan UAT dapat dilampirkan setelah pemilik keputusan mengonfirmasi secara eksplisit.

| ID | Keputusan dan pemilik yang dibutuhkan | Status dan dampak | Bukti penutupan |
|---|---|---|---|
| OD-R01 | Pemilik kredensial · Revocation dan rotation token yang relevan | BLOCKED untuk publikasi dan produksi. | Pemilik mencatat waktu, ruang lingkup, dan konfirmasi revocation/rotation tanpa nilai rahasia. |
| OD-R02 | Maintainer · Pencatatan himpunan kandidat pada branch asli | PARTIAL. Kandidat bersih dapat diperiksa. Index asli masih memiliki 15 temuan. | Tinjauan berkas yang akan dicatat dan hasil repository CI pada branch yang benar. |
| OD-R03 | QA dan pengelola infrastruktur · PostgreSQL 16.6 dan shared preflight | NOT VERIFIED untuk 16.6 lokal. Shared database menunggu akses dan persetujuan. | Run fresh, upgrade, replay, kegagalan transaksi dan restore disposable 16.6. Preflight shared read-only dan persetujuan terpisah untuk setiap tindakan. |
| OD-R04 | Purchasing dan pemilik sumber · Grain line/schedule, identitas dan otoritas koreksi setelah FINAL | BLOCKED untuk perluasan ACTUAL. UJI mempertahankan source_ref saat ini dan menolak mutasi biasa pasca-FINAL. | Kamus data, sampel yang disetujui, serta keputusan closing, koreksi, dan coverage sumber. |
| OD-R05 | Purchasing dan analis KPI · Waktu delivery fisik dan definisi metrik | BLOCKED untuk OTD-R, OTD-C dan S-LEAD. | Release dan completion fisik berwenang, definisi cohort, denominator, periode, dan sign-off metrik. |
| OD-R06 | Warehouse · Basis STOCK–COUNT, revisi resmi, planned population dan pairing | PARTIAL. I-COVER tersedia ketika deklarasi sah ada. ACTUAL membutuhkan basis yang berwenang. | Definisi snapshot, jendela pergerakan, populasi hitung, contoh revisi, designated pair dan data eligible. |
| OD-R07 | Pemilik RBAC · Batch ownership, key lintas gudang dan role ACTUAL | PARTIAL. Ownership tetap restriktif. Key yang sama pada actor/operation lintas gudang bisa konflik sesuai 019. | Persetujuan role matrix, namespace key dan rencana kompatibilitas replay jika kebijakan berubah. |
| OD-R08 | Security dan Operations · Storage privat, retensi, scanning, RPO/RTO dan backup | BLOCKED untuk produksi. Storage privat lokal dan restore sudah diuji pada UJI. | Desain deployment, izin akses dan retensi, scanning, pemantauan worker, target pemulihan, dan rehearsal restore. |
| OD-R09 | Pemilik requirement · 29 FR, 14 NFR dan target formal | NOT VERIFIED. Dokumen lokal berisi slot SOURCE REQUIRED. | ID dan redaksi sumber resmi, versi, pemilik, serta acceptance criteria dan threshold. |
| OD-R10 | Stakeholder dan dosen penguji · Sesi UAT serta keputusan penerimaan | NOT VERIFIED untuk acceptance. Panduan dan fixture siap diajukan. | Catatan observer, hasil aktual, temuan, dan persetujuan dengan lingkup serta versi yang diperiksa. |
| OD-R11 | Pemilik integrasi · Sumber ACTUAL dan izin penggunaan data | BLOCKED. | Sampel sumber sah, kontrak file, klasifikasi data, izin lintas gudang dan mode, serta acceptance sumber. |

[Register domain Phase 7](SIRIS_BACKEND_FINALIZATION_REPORT.md#register-kpi-dan-keputusan-terbuka) · [Checklist UAT](SIRIS_UAT_CHECKLIST.md)
