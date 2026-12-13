// Local backend: serves the web UI and compiles sketches with arduino-cli.
// Binds to 127.0.0.1 only. Nothing here talks to any online service.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSketch, findArduinoCli } from './compile.mjs';
import { listProjects, loadProject, loadSdCard, projectLibraries } from './projects.mjs';
import { createMyProject, deleteMyProject, listMyProjects, loadMyProject, saveMyProject } from './my-projects.mjs';
import { installedLibraries, installLibrary, searchLibraries } from './libraries.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const webDir = join(root, 'frontend', 'web');
const workDir = join(root, '.cache', 'server');
const port = Number(process.env.PORT) || 5175;
const host = '127.0.0.1';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.cur': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

// Only this page may call the compile API: blocks other websites open in the
// same browser from using the local compiler.
function sameOrigin(req) {
  const origin = req.headers.origin;
  return !origin || origin === `http://${host}:${port}` || origin === `http://localhost:${port}`;
}

async function readJson(req, limit = 1_000_000) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Requests that change something must come from this page and carry JSON.
const allowedWrite = (req) => sameOrigin(req) && String(req.headers['content-type']).startsWith('application/json');

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${host}:${port}`);
    const writing = req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE';
    if (url.pathname.startsWith('/api/') && writing && !allowedWrite(req)) {
      return send(res, 403, { ok: false, log: 'Forbidden' });
    }

    if (url.pathname === '/api/compile' && req.method === 'POST') {
      const { files, source, board = 'uno', project, fakeRamSize } = await readJson(req);
      // A project's own libraries/ folder is added for its sketch (the slug is validated by loadProject).
      const libraries = typeof project === 'string' ? await projectLibraries(project) : [];
      const fakeRam = Number.isInteger(fakeRamSize) ? fakeRamSize : 0;
      const result = await compileSketch(files ?? source, { workDir, board, libraries, fakeRamSize: fakeRam });
      console.log(`compile: ${result.ok ? 'ok' : 'failed'} in ${result.ms ?? 0} ms`);
      return send(res, 200, result);
    }

    if (url.pathname === '/api/projects' && req.method === 'GET') {
      return send(res, 200, await listProjects());
    }

    // ---- the user's own projects (my-projects/)
    if (url.pathname === '/api/my-projects') {
      if (req.method === 'GET') return send(res, 200, await listMyProjects());
      if (req.method === 'POST') return send(res, 200, await createMyProject(await readJson(req)));
    }
    const myMatch = url.pathname.match(/^\/api\/my-projects\/([a-z0-9-]+)$/);
    if (myMatch) {
      if (req.method === 'GET') {
        const project = await loadMyProject(myMatch[1]);
        return project ? send(res, 200, project) : send(res, 404, { error: 'No such project' });
      }
      if (req.method === 'PUT') return send(res, 200, await saveMyProject(myMatch[1], await readJson(req)));
      if (req.method === 'DELETE') return send(res, 200, await deleteMyProject(myMatch[1]));
    }

    // ---- Library Manager
    if (url.pathname === '/api/libraries' && req.method === 'GET') {
      return send(res, 200, await installedLibraries());
    }
    if (url.pathname === '/api/libraries/search' && req.method === 'GET') {
      return send(res, 200, await searchLibraries(url.searchParams.get('q')));
    }
    if (url.pathname === '/api/libraries/install' && req.method === 'POST') {
      const { name, version } = await readJson(req);
      const result = await installLibrary(name, version);
      console.log(`library installed: ${name}${version ? `@${version}` : ''}`);
      return send(res, 200, result);
    }

    const sdMatch = url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/sdcard$/);
    if (sdMatch && req.method === 'GET') {
      const sd = await loadSdCard(sdMatch[1]);
      if (!sd) return send(res, 404, { error: 'No SD card for this project' });
      return send(res, 200, { dirs: sd.dirs, files: sd.files.map((f) => ({ path: f.path, base64: f.data.toString('base64') })) });
    }

    const projectMatch = url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)$/);
    if (projectMatch && req.method === 'GET') {
      const project = await loadProject(projectMatch[1]);
      return project ? send(res, 200, project) : send(res, 404, { error: 'No such project' });
    }

    if (req.method === 'GET') {
      const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
      const file = normalize(join(webDir, rel));
      if (!file.startsWith(webDir + sep)) return send(res, 404, 'Not found', 'text/plain');
      const body = await readFile(file).catch(() => null);
      if (!body) return send(res, 404, 'Not found', 'text/plain');
      return send(res, 200, body, types[extname(file)] ?? 'application/octet-stream');
    }

    send(res, 405, 'Method not allowed', 'text/plain');
  } catch (err) {
    send(res, 400, { ok: false, log: String(err.message ?? err) });
  }
});

server.listen(port, host, () => {
  console.log(`rel-simulator running at http://${host}:${port}`);
  console.log(`arduino-cli: ${findArduinoCli()}`);
});
