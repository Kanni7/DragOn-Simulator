// The online compiler (backend/server/compile-service.mjs), started as its own process
// the way Render runs it: health check, which pages may call it from a browser,
// real compiles, and the limits that protect it on the open internet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { keepCompilerEnv } from '../backend/server/clean-env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED = 'http://allowed.example';
const BLINK = 'void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, HIGH); delay(100); digitalWrite(13, LOW); delay(100); }\n';

const freePort = () => new Promise((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

async function startService(t, env) {
  const port = await freePort();
  const child = spawn(process.execPath, ['backend/server/compile-service.mjs'], {
    cwd: root, env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ALLOWED_ORIGINS: ALLOWED, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('listening')) resolve(); });
    child.on('exit', (code) => reject(new Error(`service exited with ${code}`)));
  });
  const base = `http://127.0.0.1:${port}`;
  const compile = (body, origin = ALLOWED, raw) => fetch(`${base}/api/compile`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: raw ?? JSON.stringify(body),
  });
  return { base, compile };
}

test('online compiler: health, CORS for the allowed page only, compiles, errors and limits', { timeout: 300_000 }, async (t) => {
  const { base, compile } = await startService(t, { RATE_LIMIT: '4' });

  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);

  const preflight = (origin) => fetch(`${base}/api/compile`, {
    method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
  });
  const ok = await preflight(ALLOWED);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), ALLOWED);
  assert.match(ok.headers.get('access-control-allow-headers'), /Content-Type/i);
  const other = await preflight('https://elsewhere.example');
  assert.equal(other.status, 403);
  assert.equal(other.headers.get('access-control-allow-origin'), null);

  // 1st compile: a sketch that builds, answered with the page's CORS header.
  const built = await compile({ files: { 'my.ino': BLINK }, board: 'uno' });
  assert.equal(built.status, 200);
  assert.equal(built.headers.get('access-control-allow-origin'), ALLOWED);
  const result = await built.json();
  assert.equal(result.ok, true, result.log);
  assert.match(result.hex, /^:[0-9A-F]{8}/);
  t.diagnostic(`blink compiled in ${result.ms} ms`);

  // 2nd: a compile error comes back as the compiler's message, with the user's file name.
  const broken = await (await compile({ files: { 'my.ino': 'void setup() { nope(); }\nvoid loop() {}\n' }, board: 'nano' })).json();
  assert.equal(broken.ok, false);
  assert.match(broken.log, /my\.ino:1:\d+: error: 'nope' was not declared/);

  // Refused before compiling (not counted): another page, unknown board, too large, not JSON.
  assert.equal((await compile({ files: { 'a.ino': BLINK } }, 'https://elsewhere.example')).status, 403);
  assert.equal((await compile({ files: { 'a.ino': BLINK }, board: 'esp32' })).status, 400);
  assert.equal((await compile({ files: { 'a.ino': 'x'.repeat(700_000) }, board: 'uno' })).status, 413);
  const notJson = await fetch(`${base}/api/compile`, { method: 'POST', headers: { Origin: ALLOWED, 'Content-Type': 'text/plain' }, body: 'hi' });
  assert.equal(notJson.status, 415);
  assert.equal((await fetch(`${base}/anything-else`)).status, 404);

  // 3rd and 4th compiles are allowed (RATE_LIMIT=4), the 5th from the same address is not.
  for (let i = 0; i < 2; i++) assert.equal((await compile({ files: { 'a.ino': BLINK }, board: 'uno' })).status, 200);
  const limited = await compile({ files: { 'a.ino': BLINK }, board: 'uno' });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('access-control-allow-origin'), ALLOWED);
  assert.match((await limited.json()).log, /Too many compiles/);
});

test('online compiler: arduino-cli keeps only paths and Arduino settings from the environment', () => {
  const env = {
    PATH: '/usr/bin', HOME: '/home/node', ARDUINO_DIRECTORIES_DATA: '/data', LANG: 'C.UTF-8',
    RENDER_SERVICE_ID: 'srv-123', API_TOKEN: 'do-not-leak-42', ALLOWED_ORIGINS: 'https://x', NODE_OPTIONS: '--inspect',
  };
  const removed = keepCompilerEnv(env);
  assert.deepEqual(Object.keys(env).sort(), ['ARDUINO_DIRECTORIES_DATA', 'HOME', 'LANG', 'PATH']);
  assert.deepEqual(removed.sort(), ['ALLOWED_ORIGINS', 'API_TOKEN', 'NODE_OPTIONS', 'RENDER_SERVICE_ID']);
});
