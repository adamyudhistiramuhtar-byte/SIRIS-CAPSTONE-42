<script setup lang="ts">
import { computed } from 'vue';
import {
  Activity,
  ArrowRight,
  BellRing,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileSearch,
  FileSpreadsheet,
  Gauge,
  History,
  Layers,
  Truck,
} from 'lucide-vue-next';
import { canViewPage } from '../shared/access/access-matrix';
import { sessionStore } from '../shared/session/session-context';

const allQuickTasks = [
  {
    title: 'Impor Referensi Pesanan Masuk',
    description: 'Unggah file referensi PO/Inbound EXPECTED dari Erasoft.',
    path: '/inbound/import-reference',
    icon: FileSpreadsheet,
    badge: 'UC-01',
  },
  {
    title: 'Impor Jadwal Kedatangan Supplier',
    description: 'Unggah file jadwal kedatangan supplier dari Erasoft.',
    path: '/inbound/import-commitment',
    icon: Truck,
    badge: 'UC-02',
  },
  {
    title: 'Keterlambatan dan Selisih Penerimaan',
    description: 'Tinjau delivery delay dan quantity mismatch supplier.',
    path: '/inbound/exceptions',
    icon: Clock,
    badge: 'UC-04',
  },
  {
    title: 'Pemberitahuan Pesanan Masuk',
    description: 'Lihat daftar pemberitahuan pesanan masuk yang perlu ditindaklanjuti.',
    path: '/inbound/notices',
    icon: BellRing,
    badge: 'UC-05',
  },
  {
    title: 'Kebutuhan Material Work Order',
    description: 'Lihat kebutuhan material per work order untuk mendukung perencanaan produksi.',
    path: '/materials/work-orders',
    icon: ClipboardList,
    badge: 'UC-06',
  },
  {
    title: 'Kinerja Supplier',
    description: 'Pantau metrik ketepatan dan kualitas pasokan supplier.',
    path: '/inbound/metrics',
    icon: Gauge,
    badge: 'UC-08',
  },
  {
    title: 'Impor Saldo Stok',
    description: 'Unggah snapshot saldo akhir stok (QTY AKHIR) gudang.',
    path: '/inventory/import-stock',
    icon: Boxes,
    badge: 'UC-09',
  },
  {
    title: 'Impor Hasil Stok Opname',
    description: 'Unggah hasil hitung fisik stok opname untuk gudang.',
    path: '/inventory/import-count',
    icon: ClipboardCheck,
    badge: 'UC-10',
  },
  {
    title: 'Bukti Kartu Stok',
    description: 'Unggah dan unduh bukti pendukung kartu stok per baris stok.',
    path: '/inventory/evidence',
    icon: FileSearch,
    badge: 'UC-11',
  },
  {
    title: 'Rekonsiliasi Stok',
    description: 'Muat pratinjau dan simpan run perbandingan stok sistem dengan hasil hitung fisik.',
    path: '/inventory/reconcile',
    icon: Layers,
    badge: 'UC-12',
  },
  {
    title: 'Riwayat Rekonsiliasi',
    description: 'Telusuri run rekonsiliasi tersimpan beserta rincian selisih per material.',
    path: '/inventory/history',
    icon: History,
    badge: 'UC-13',
  },
  {
    title: 'Akurasi Persediaan',
    description: 'Pantau metrik akurasi persediaan berdasarkan run rekonsiliasi.',
    path: '/inventory/metrics',
    icon: Gauge,
    badge: 'UC-14',
  },
  {
    title: 'Riwayat Aktivitas Sistem',
    description: 'Telusuri jejak audit aktivitas pengguna dan modul.',
    path: '/audit',
    icon: Activity,
    badge: 'UC-15',
  },
];

// Pintasan hanya tampil untuk halaman yang diizinkan bagi role dan mode saat ini (SRS-36 §6.2).
const quickTasks = computed(() =>
  allQuickTasks.filter((task) =>
    canViewPage(sessionStore.state.role, task.badge, sessionStore.state.mode),
  ),
);
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6">
    <!-- Status lingkungan UJI -->
    <div class="p-4 rounded-lg bg-siris-info-bg border border-siris-info flex items-start gap-3">
      <CheckCircle2
        class="w-5 h-5 text-siris-primary shrink-0 mt-0.5"
        aria-hidden="true"
      />
      <div>
        <h2 class="text-sm font-semibold text-siris-primary">
          Lingkungan UJI Aktif
        </h2>
        <p class="text-xs text-siris-muted mt-0.5">
          Aplikasi beroperasi dalam lingkungan pengujian berlabel UJI. Seluruh angka dan berkas adalah data simulasi, bukan data operasional mitra.
        </p>
      </div>
    </div>

    <!-- Quick Tasks Section: disembunyikan bila tidak ada pintasan yang diizinkan bagi role ini -->
    <div v-if="quickTasks.length > 0">
      <h2 class="text-sm font-bold uppercase tracking-wider text-siris-muted mb-3">
        Alur Kerja Utama
      </h2>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <router-link
          v-for="task in quickTasks"
          :key="task.path"
          :to="task.path"
          class="p-4 rounded-lg bg-siris-card border border-siris-border hover:border-siris-primary hover:shadow-sm transition-all group flex flex-col justify-between"
        >
          <div>
            <div class="flex items-center justify-between">
              <span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-siris-canvas text-siris-muted border border-siris-border">
                {{ task.badge }}
              </span>
              <component
                :is="task.icon"
                class="w-5 h-5 text-siris-muted group-hover:text-siris-primary transition-colors"
                aria-hidden="true"
              />
            </div>
            <h3 class="text-sm font-semibold text-siris-ink group-hover:text-siris-primary transition-colors mt-2">
              {{ task.title }}
            </h3>
            <p class="text-xs text-siris-muted mt-1 leading-relaxed">
              {{ task.description }}
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-siris-border flex items-center justify-between text-xs font-medium text-siris-primary">
            <span>Buka tugas</span>
            <ArrowRight
              class="w-3.5 h-3.5 transform group-hover:translate-x-1 transition-transform"
              aria-hidden="true"
            />
          </div>
        </router-link>
      </div>
    </div>

    <!-- Technical Scope & Constraints Info -->
    <div class="p-4 rounded-lg bg-siris-card border border-siris-border space-y-2">
      <h2 class="text-xs font-bold uppercase tracking-wider text-siris-muted">
        Batasan & Integritas Operasional
      </h2>
      <ul class="text-xs text-siris-muted space-y-1 list-disc list-inside">
        <li>Erasoft ERP tetap menjadi sistem transaksi utama; SIRIS membaca data melalui berkas impor.</li>
        <li>Tidak ada writeback langsung, OCR, penyesuaian stok otomatis, atau portal supplier eksternal.</li>
        <li>Seluruh data uji dipisahkan dari data operasional aktual mitra (PT Harina Chemicals Industry).</li>
      </ul>
    </div>
  </div>
</template>
