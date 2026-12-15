import { onBeforeUnmount, onMounted } from 'vue';

/**
 * Menjalankan pemuatan data secara berkala selama halaman aktif.
 * - Melewati tick saat tab tidak terlihat atau saat pemuatan sebelumnya masih berjalan.
 * - Memuat ulang segera ketika tab kembali terlihat.
 */
export function useAutoRefresh(load: () => void | Promise<void>, intervalMs = 20000) {
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;

  async function run() {
    if (inFlight || document.visibilityState !== 'visible') return;
    inFlight = true;
    try {
      await load();
    } finally {
      inFlight = false;
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') void run();
  }

  onMounted(() => {
    timer = setInterval(() => { void run(); }, intervalMs);
    document.addEventListener('visibilitychange', onVisibilityChange);
  });

  onBeforeUnmount(() => {
    if (timer) clearInterval(timer);
    timer = null;
    document.removeEventListener('visibilitychange', onVisibilityChange);
  });

  return { refreshNow: run };
}
