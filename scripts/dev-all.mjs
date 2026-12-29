import { spawn } from 'node:child_process';

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children = [
  spawn(npmCmd, ['run', 'dev:api'], { stdio: 'inherit' }),
  spawn(npmCmd, ['run', 'dev:web'], { stdio: 'inherit' }),
];

let exiting = false;
function shutdown(signal) {
  if (exiting) return;
  exiting = true;
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

let exitCode = 0;
let remaining = children.length;
for (const child of children) {
  child.on('exit', (code) => {
    if (code && code !== 0 && !exiting) exitCode = code;
    if (!exiting) shutdown('SIGTERM');
    remaining -= 1;
    if (remaining === 0) process.exit(exitCode);
  });
}
