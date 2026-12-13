// The online compiler: compiles sketches for the online demo (the static site,
// npm run build:static) so changed code runs there too. Runs in a container on
// Render (compiler/Dockerfile, render.yaml); also runs locally for testing:
//
//   ALLOWED_ORIGINS=http://127.0.0.1:5180 PORT=5181 node server/compile-service.mjs
//
// Only POST /api/compile and GET /health. Anyone on the internet can reach it, so:
// browsers may call it only from the pages in ALLOWED_ORIGINS; one compile at a
// time with a short queue; a limit per address; a size limit (compile.mjs); and
// arduino-cli runs with a minimal environment. Put no secrets in this service's
// environment or image: a sketch can make the compiler read files it can see.
//
// Environment: PORT (Render sets it), HOST (default 0.0.0.0), ALLOWED_ORIGINS
// (comma-separated), RATE_LIMIT (compiles per address per 10 minutes, default 30),
// MAX_QUEUE (default 6).

import { createServer } from 'node:http';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSketch, findArduinoCli, FQBN } from './compile.mjs';
import { keepCompilerEnv } from './clean-env.mjs';
import { projectLibraries } from './projects.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
// The same folder as scripts/warm-compiler.mjs, which builds every example once into it.
const SERVICE_WORK_DIR = join(root, '.cache', 'service');

const port = Number(process.env.PORT) || 10000;
const host = process.env.HOST || '0.0.0.0';
const allowed = new Set((process.env.ALLOWED_ORIGINS ?? 'https://dragon-simulator.vercel.app')
  .split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean));
const RATE_LIMIT = Number(process.env.RATE_LIMIT) || 30;
const RATE_WINDOW_MS = 10 * 60_000;
const MAX_QUEUE = Number(process.env.MAX_QUEUE) || 6;
const MAX_BUILD_DIRS = 80;
const MAX_BODY = 600_000;

// arduino-cli and the compiler get only what they need from the environment
// (the settings above are read first).
keepCompilerEnv();

function send(res, status, body, origin) {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (origin && allowed.has(origin)) {
    Object.assign(headers, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
  }
  res.writeHead(status, headers);
  res.end(body === null ? undefined : JSON.stringify(body));
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('The sketch is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Compiles per address in the last 10 minutes (behind Render's proxy: the first X-Forwarded-For entry).
const recent = new Map();
function overLimit(req) {
  const address = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress || '?';
  const now = Date.now();
  const times = (recent.get(address) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (times.length >= RATE_LIMIT) {
    recent.set(address, times);
    return true;
  }
  times.push(now);
  recent.set(address, times);
  if (recent.size > 5000) for (const [key, list] of recent) if (!list.some((t) => now - t < RATE_WINDOW_MS)) recent.delete(key);
  return false;
}

let pending = 0;
let compiled = 0;

// Build folders are kept per file set so repeat compiles are fast; anyone can
// send new file names, so the folder is emptied when it grows too large.
async function tidyWorkDir() {
  if (pending > 0) return;
  const entries = await readdir(SERVICE_WORK_DIR).catch(() => []);
  if (entries.length > MAX_BUILD_DIRS) await rm(SERVICE_WORK_DIR, { recursive: true, force: true });
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin ? String(req.headers.origin) : '';
  try {
    const { pathname } = new URL(req.url, 'http://service');
    if (pathname === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
      return send(res, 200, { ok: true, queue: pending, compiled }, origin);
    }
    if (pathname !== '/api/compile') return send(res, 404, { ok: false, log: 'Not found' }, origin);
    // A browser may call this only from the allowed pages (other clients send no Origin).
    if (origin && !allowed.has(origin)) return send(res, 403, { ok: false, log: 'This page may not use the online compiler.' }, '');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      });
      return res.end();
    }
    if (req.method !== 'POST') return send(res, 405, { ok: false, log: 'Use POST.' }, origin);
    if (!String(req.headers['content-type']).startsWith('application/json')) {
      return send(res, 415, { ok: false, log: 'Send JSON.' }, origin);
    }

    const body = await readJson(req);
    const board = typeof body.board === 'string' ? body.board : 'uno';
    if (!FQBN[board]) return send(res, 400, { ok: false, log: `Unknown board "${board}".` }, origin);
    if (overLimit(req)) return send(res, 429, { ok: false, log: 'Too many compiles from here: wait a few minutes.' }, origin);
    if (pending >= MAX_QUEUE) return send(res, 503, { ok: false, log: 'The online compiler is busy: try again in a minute.' }, origin);

    await tidyWorkDir();
    pending++;
    let result;
    try {
      // An example's own libraries/ folder (the slug is checked by loadProject).
      const libraries = typeof body.project === 'string' ? await projectLibraries(body.project) : [];
      const fakeRamSize = Number.isInteger(body.fakeRamSize) ? body.fakeRamSize : 0;
      result = await compileSketch(body.files, { workDir: SERVICE_WORK_DIR, board, libraries, fakeRamSize });
    } finally {
      pending--;
    }
    compiled++;
    console.log(`compile ${board}: ${result.ok ? 'ok' : 'failed'} in ${result.ms ?? 0} ms (queue ${pending})`);
    return send(res, 200, result, origin);
  } catch (err) {
    return send(res, err.status ?? 400, { ok: false, log: String(err.message ?? err) }, origin);
  }
});

server.listen(port, host, () => {
  console.log(`online compiler listening on http://${host}:${port}`);
  console.log(`arduino-cli: ${findArduinoCli()}; pages allowed: ${[...allowed].join(', ')}`);
});
