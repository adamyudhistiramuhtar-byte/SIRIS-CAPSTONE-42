import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { config } from 'dotenv';
import { fileURLToPath, URL } from 'node:url';

const localApiEnv: Record<string, string> = {};
config({
  path: process.env.DOTENV_CONFIG_PATH || fileURLToPath(new URL('../../.env', import.meta.url)),
  processEnv: localApiEnv,
});
const configuredPort = process.env.PORT ?? localApiEnv.PORT;
const apiPort = configuredPort && /^\d{1,5}$/.test(configuredPort) &&
  Number(configuredPort) >= 1 && Number(configuredPort) <= 65_535 ? Number(configuredPort) : 3001;

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    fs: {
      deny: [
        '.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/docs/Mitra/**', '**/private/**',
        '**/local-artifacts/**', '**/SIRIS_PAKET_DEMO_UJI/**', '**/screenshots/**',
        '**/release-evidence/**', '**/credential.md', '**/AGENTS.md',
      ],
    },
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
  // @ts-expect-error vitest options
  test: {
    environment: 'jsdom',
    globals: true,
  },
});
