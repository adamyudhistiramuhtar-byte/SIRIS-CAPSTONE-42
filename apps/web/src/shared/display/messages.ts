import { ApiClientError } from '../api/client';

const issues: Record<string, string> = {
  STOCK_MISSING: 'Lengkapi saldo stok sistem untuk barang ini.',
  COUNT_MISSING: 'Lengkapi hasil hitung fisik untuk barang ini.',
  NOT_COUNTED: 'Barang belum dihitung. Catat hasil ketika penghitungan selesai.',
  OUTSIDE_COUNT_POPULATION: 'Barang berada di luar daftar penghitungan. Periksa daftar barang.',
  RELEASE_MISSING: 'Lengkapi tanggal pesanan dilepas pada berkas asal.',
  INVALID_FILE: 'Periksa format berkas, nama kolom, dan isi baris yang ditandai.',
  INVALID_FILE_TYPE: 'Format berkas tidak didukung. Pilih format yang sesuai.',
  INVALID_CORRECTION: 'Periksa catatan asal dan data pengganti untuk koreksi ini.',
  INVALID_CLOSING: 'Periksa nomor penutupan dan jumlah barang yang diterima.',
  NOT_COUNTED_VALUE: 'Kosongkan jumlah fisik untuk barang yang belum dihitung.',
  DUPLICATE: 'Catatan ini muncul lebih dari sekali. Periksa baris yang sama.',
  DUPLICATE_SOURCE: 'Data yang sama sudah pernah diunggah. Periksa riwayat unggahan.',
  MISSING_BALANCE: 'Saldo stok sistem belum tersedia. Lengkapi data stok terlebih dahulu.',
  MISSING_REFERENCE: 'Data asal belum ditemukan. Periksa nomor rujukan dan gudang.',
  MODE_MISMATCH: 'Jenis data berbeda. Gunakan berkas yang sesuai dengan jenis data aktif.',
  WAREHOUSE_MISMATCH: 'Data berasal dari gudang lain. Pilih gudang yang sesuai.',
  CUTOFF_MISMATCH: 'Waktu acuan kedua data berbeda. Pilih periode stok yang sama.',
  CUTOFF_UNVERIFIED: 'Periode stok belum dapat digunakan. Pilih periode yang tersedia.',
  AMBIGUOUS_PAIR: 'Ada beberapa pilihan data stok. Periksa versi data yang akan dibandingkan.',
  OPTIONAL_COMPONENT_MISSING: 'Sebagian data pelengkap belum tersedia. Tinjau sebelum menyimpan.',
  UOM_MISMATCH: 'Satuan berbeda. Periksa satuan barang pada kedua sumber.',
  CONFLICT: 'Data bertentangan dengan catatan yang ada. Periksa kembali data asal.',
  INVALID: 'Perbaiki nilai pada baris yang ditandai.',
};

const errors: Record<string, string> = {
  ...issues,
  IDEMPOTENCY_CONFLICT: 'Permintaan berbeda dari proses sebelumnya. Periksa data sebelum mencoba kembali.',
  PREVIEW_STALE: 'Data telah berubah. Periksa ulang sebelum menyimpan.',
  PREVIEW_EXPIRED: 'Masa berlaku hasil pemeriksaan telah habis. Lakukan pemeriksaan ulang.',
  PREVIEW_CHANGED: 'Hasil pemeriksaan berubah. Tinjau kembali data terbaru.',
  REPORT_PREVIEW_STALE: 'Data laporan berubah. Tinjau ulang laporan sebelum menyimpan.',
  PAIR_STALE: 'Data stok yang dibandingkan telah berubah. Lakukan perbandingan ulang.',
  PAIR_PREVIEW_REQUIRED: 'Tinjau hasil perbandingan sebelum menyimpan.',
  STALE_VERSION: 'Data telah diperbarui oleh pengguna lain. Muat ulang halaman.',
  STATE_CONFLICT: 'Status data telah berubah. Periksa kembali sebelum melanjutkan.',
  BATCH_STATE_INVALID: 'Unggahan tidak dapat diproses pada status saat ini. Periksa riwayat unggahan.',
  SOURCE_REQUIRED: 'Data yang diperlukan belum tersedia. Lengkapi data asal terlebih dahulu.',
  MODE_NOT_ENABLED: 'Jenis data ini belum dapat digunakan.',
  SOURCE_NOT_AVAILABLE: 'Sumber data belum tersedia.',
  VALIDATION_FAILED: 'Data belum lolos pemeriksaan. Perbaiki bagian yang ditandai.',
  WARNING_ACKNOWLEDGEMENT_OPEN: 'Periksa dan konfirmasi peringatan sebelum menyimpan data.',
  APPROVAL_REQUIRED: 'Data perlu diperiksa dan disetujui sebelum diterapkan.',
  ACCESS_DENIED: 'Akun Anda tidak memiliki izin untuk melakukan tindakan ini.',
  UNKNOWN_OUTCOME: 'Hasil penyimpanan belum dapat dipastikan. Periksa status sebelum mencoba kembali.',
  TRANSACTION_FAILED: 'Data gagal disimpan. Coba kembali.',
  NETWORK_ERROR: 'Koneksi terganggu. Periksa internet dan coba kembali.',
  REQUEST_TIMEOUT: 'Sistem membutuhkan waktu lebih lama. Coba kembali.',
  INVALID_METRICS_QUERY: 'Periksa periode penilaian dan filter yang dipilih.',
  INVALID_RESPONSE: 'Data belum dapat dimuat. Coba kembali atau hubungi pengelola.',
  KPI_EFFECTIVE_OVERLAP: 'Sudah ada aturan penilaian yang berlaku pada periode ini. Pilih periode lain.',
  EVIDENCE_NOT_READY: 'Bukti masih diproses. Tunggu hingga bukti siap digunakan.',
  SELF_APPROVAL_FORBIDDEN: 'Minta pengguna lain yang berwenang untuk memeriksa pengajuan ini.',
};

const byStatus: Record<number, string> = {
  400: 'Periksa kelengkapan dan format data, lalu coba lagi.',
  401: 'Sesi Anda berakhir. Masuk kembali.',
  403: 'Anda tidak memiliki akses ke halaman ini.',
  404: 'Data atau halaman tidak ditemukan.',
  409: 'Data berubah. Muat ulang dan periksa kembali sebelum melanjutkan.',
  410: 'Data sudah kedaluwarsa. Muat ulang dan periksa kembali.',
  413: 'Ukuran berkas terlalu besar. Pilih berkas yang lebih kecil.',
  415: issues.INVALID_FILE_TYPE,
  422: errors.VALIDATION_FAILED,
  429: 'Terlalu banyak permintaan. Tunggu sebentar sebelum mencoba lagi.',
  500: 'Terjadi gangguan pada sistem. Coba kembali nanti.',
  503: 'Sistem sedang tidak tersedia. Coba kembali nanti.',
};

export function issueMessage(code: string, severity?: string): string {
  if (Object.prototype.hasOwnProperty.call(issues, code)) return issues[code];
  return severity === 'WARNING' ? 'Periksa kembali data yang ditandai sebelum menyimpan.' : errors.VALIDATION_FAILED;
}

export function apiMessage(cause: unknown, fallback = 'Permintaan belum berhasil. Periksa koneksi dan coba lagi.'): string {
  if (!(cause instanceof ApiClientError)) return fallback;
  if (cause.outcome === 'unknown') return errors.UNKNOWN_OUTCOME;
  if (cause.statusCode === 401) return byStatus[401];
  if (Object.prototype.hasOwnProperty.call(errors, cause.code)) return errors[cause.code];
  return byStatus[cause.statusCode] ?? fallback;
}


const recoveryMessages: Record<string, string> = {
  UNKNOWN: 'Hasil proses sebelumnya belum diketahui. Periksa status sebelum mengulang.',
  CHANGED: 'Data berubah. Periksa kembali berkas dan hasil pemeriksaan.',
  CANCELLED: 'Unggahan dibatalkan. Unggah berkas baru jika diperlukan.',
  COMMITTED: 'Data sudah tersimpan.',
  INVALID: 'Perbaiki baris yang ditandai dan unggah berkas baru.',
  EXPIRED: 'Masa berlaku hasil pemeriksaan habis. Periksa ulang unggahan ini.',
  STAGED: 'Berkas sudah diterima. Lanjutkan ke pemeriksaan data.',
  VALID: 'Data sudah diperiksa. Tinjau hasilnya sebelum menyimpan.',
};

export function recoveryMessage(outcome: string, actions: string[]) {
  if (outcome === 'CHANGED' && actions.includes('NEW_UPLOAD')) return 'Berkas berbeda. Buat unggahan baru.';
  return recoveryMessages[outcome] ?? 'Periksa kembali status unggahan sebelum melanjutkan.';
}

// The API supplies these notes as prose, without a stable identifier.
const assessmentNotes = new Map([
  ['Cakupan UJI memakai daftar material yang direncanakan saat impor hasil hitung.', 'Cakupan simulasi mengikuti daftar barang yang dijadwalkan untuk dihitung saat hasil hitung diunggah.'],
  ['Periode baku I-REPEAT dan otoritas pemilihan sumber ACTUAL belum disahkan.', 'Periode penilaian selisih berulang dan pihak yang memilih sumber data operasional belum ditetapkan.'],
  ['Otoritas pemilihan revisi dan basis waktu ACTUAL memerlukan keputusan stakeholder.', 'Pihak yang memilih versi data dan waktu acuan untuk data operasional belum ditetapkan.'],
  ['OD-06: basis tanggal delay, validitas penutup, dan koreksi receiving masih OPEN.', 'Tanggal acuan keterlambatan, syarat penutupan pesanan, dan cara mengoreksi penerimaan masih dalam peninjauan.'],
  ['UJI memakai waktu penerimaan final positif dengan referensi bukti kedatangan fisik.', 'Simulasi memakai waktu penerimaan akhir dengan jumlah lebih dari nol dan bukti kedatangan barang.'],
  ['Definisi SRC-09 digunakan dalam evaluasi UJI. Populasi, periode baku dan penerapan ACTUAL masih membutuhkan pengesahan.', 'Cakupan dan periode penilaian ini berlaku untuk simulasi. Penerapannya pada data operasional belum ditetapkan.'],
  ['CF-06: batas expected_quantity nol tetap memakai aturan kandidat UJI dan dilaporkan sebagai eksklusi.', 'Dalam simulasi, pesanan dengan jumlah nol dicatat sebagai data yang tidak dihitung.'],
]);

export function assessmentNote(note: string): string {
  return assessmentNotes.get(note) ?? 'Ada catatan tambahan tentang batas penggunaan data. Lihat Detail Teknis.';
}
