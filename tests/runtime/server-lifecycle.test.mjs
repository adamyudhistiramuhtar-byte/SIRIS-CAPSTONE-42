import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import pg from 'pg';

const executable = new URL('../../apps/api/dist/server.js', import.meta.url);

async function unusedPort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function launch(context, options) {
  const child = spawn(process.execPath, [decodeURIComponent(executable.pathname)], {
    env: { ...process.env, ...options }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output += chunk; });
  const finished = once(child, 'exit');
  context.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await finished;
  });
  return { child, finished, output: () => output };
}

async function waitFor(read, pattern) {
  const until = Date.now() + 8_000;
  while (!pattern.test(read()) && Date.now() < until) await pause(30);
  assert.match(read(), pattern);
}

test('compiled API exposes distinct health and readiness, releases workers and DB on SIGTERM', { timeout: 25_000 }, async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/siris_ci');
  url.searchParams.set('application_name', 'siris-release-server');
  const port = await unusedPort();
  const running = launch(t, { PORT: String(port), DATABASE_URL: url.href });
  await waitFor(running.output, /API_LISTENING/);
  const base = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(`${base}/health`)).status, 200);
  assert.equal((await fetch(`${base}/ready`)).status, 200);
  await waitFor(running.output, /EVIDENCE_QUEUE_STATUS/);

  const conflict = launch(t, { PORT: String(port) });
  assert.deepEqual(await conflict.finished, [1, null]);
  assert.match(conflict.output(), /EADDRINUSE/);

  // Hold a valid HTTP request open while shutdown stops accepting new connections.
  const pending = http.request(`${base}/api/v1/auth/login`, {
    method: 'POST', agent: false,
    headers: { 'Content-Type': 'application/json', 'Content-Length': 2, Origin: process.env.ALLOWED_ORIGIN },
  });
  const response = once(pending, 'response');
  pending.write('{');
  await waitFor(running.output, /EVIDENCE_QUEUE_STATUS/);
  await pause(100);
  running.child.kill('SIGTERM');
  await waitFor(running.output, /API_SHUTDOWN/);
  pending.end('}');
  const [reply] = await response;
  reply.resume();
  await once(reply, 'end');
  assert.equal(reply.statusCode, 400);
  assert.deepEqual(await running.finished, [0, null]);
  assert.doesNotMatch(running.output(), /API_SHUTDOWN_TIMEOUT/);

  const observer = new pg.Client({ connectionString: process.env.DATABASE_MIGRATION_URL });
  await observer.connect();
  try {
    const { rows } = await observer.query("SELECT pid FROM pg_stat_activity WHERE application_name='siris-release-server'");
    assert.deepEqual(rows, []);
  } finally {
    await observer.end();
  }
});

test('unavailable database fails readiness and invalid port fails startup', { timeout: 15_000 }, async (t) => {
  const invalid = launch(t, { PORT: '1234garbage' });
  assert.deepEqual(await invalid.finished, [1, null]);
  assert.match(invalid.output(), /PORT harus berupa bilangan bulat/);
  const port = await unusedPort();
  const missing = new URL(process.env.DATABASE_URL);
  missing.pathname = '/siris_test_intentionally_missing';
  const running = launch(t, { PORT: String(port), DATABASE_URL: missing.href });
  await waitFor(running.output, /API_LISTENING/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
  const ready = await fetch(`http://127.0.0.1:${port}/ready`);
  assert.equal(ready.status, 503);
  const { error } = await ready.json();
  assert.deepEqual(error, { code: 'SERVICE_NOT_READY', message: 'Layanan belum siap.' });
  assert.doesNotMatch(running.output(), /siris_test_intentionally_missing/);
  running.child.kill('SIGTERM');
  assert.deepEqual(await running.finished, [0, null]);
});
