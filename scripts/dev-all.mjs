import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

const localApiEnv = {};
config({
  path: process.env.DOTENV_CONFIG_PATH || fileURLToPath(new URL('../.env', import.meta.url)),
  processEnv: localApiEnv,
});
const webOrigin = 'http://localhost:5173';
const allowedOrigins = (process.env.ALLOWED_ORIGIN ?? localApiEnv.ALLOWED_ORIGIN ?? webOrigin)
  .split(',').map((origin) => origin.trim());
if (!allowedOrigins.includes(webOrigin)) {
  console.error(`Tambahkan ${webOrigin} ke ALLOWED_ORIGIN di konfigurasi lokal API, lalu jalankan kembali npm run dev:all.`);
  process.exit(1);
}

const npmCli = process.env.npm_execpath;
const useProcessGroup = process.platform !== 'win32';
const children = ['dev:api', 'dev:web'].map((script) =>
  spawn(process.execPath, [npmCli, 'run', script], { stdio: 'inherit', detached: useProcessGroup }),
);

let exiting = false;
function shutdown(signal) {
  if (exiting) return;
  exiting = true;
  for (const child of children) {
    if (!child.pid) continue;
    if (useProcessGroup) {
      try {
        process.kill(-child.pid, signal);
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    } else {
      child.kill(signal);
    }
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

let exitCode = 0;
let remaining = children.length;
for (const [index, child] of children.entries()) {
  child.on('error', () => {
    console.error(`Gagal menjalankan layanan ${index === 0 ? 'API' : 'web'}.`);
    exitCode = 1;
    shutdown('SIGTERM');
  });
  child.on('close', (code) => {
    if (!exiting) {
      exitCode = code || 1;
      shutdown('SIGTERM');
    }
    if (--remaining === 0) process.exitCode = exitCode;
  });
}
