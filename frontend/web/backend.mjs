// Where the page gets its projects and compiles sketches.
//
// - Local version (npm start): the Node server in backend/server/ compiles with
//   arduino-cli and keeps your projects in backend/my-projects/ on this computer.
// - Online demo (a static site, frontend/scripts/build-static.mjs): the example projects
//   are plain files under /data/; there is no compiler, so a sketch runs when
//   firmware for exactly its code was built in advance (the examples and the
//   starter sketches, see src/firmware-key.mjs); other code is sent to the
//   online compiler (server/compile-service.mjs, on Render) when the site was
//   built with one (COMPILE_URL); your projects are kept in this browser
//   (localStorage).
//
// The demo's index.html carries <meta name="rel-static"> and, with an online
// compiler, <meta name="rel-compile-url">.

import { firmwareKey } from '../src/firmware-key.mjs';

export const isStatic = !!document.querySelector('meta[name="rel-static"]');
export const compileUrl = isStatic
  ? (document.querySelector('meta[name="rel-compile-url"]')?.content ?? '').replace(/\/+$/, '')
  : '';

// The free online compiler sleeps when unused: wake it as soon as the page opens.
if (compileUrl) fetch(`${compileUrl}/health`, { mode: 'no-cors' }).catch(() => {});

export const LOCAL_ONLY = 'Compiling needs the local version of the simulator (npm start in rel-simulator/): '
  + 'this online demo has no Arduino compiler.';

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function send(url, body, method = 'POST') {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.log || out.error || `HTTP ${res.status}`);
  return out;
}

const enc = encodeURIComponent;

// ---- local version: the Node server

const server = {
  listProjects: () => getJson('/api/projects'),
  loadProject: (slug) => getJson(`/api/projects/${enc(slug)}`),
  sdcard: (slug) => getJson(`/api/projects/${enc(slug)}/sdcard`),
  async compile(body) {
    try {
      const res = await fetch('/api/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return await res.json();
    } catch (err) {
      return { ok: false, log: `Could not reach the local server: ${err.message}` };
    }
  },
  listMine: () => getJson('/api/my-projects'),
  loadMine: (slug) => getJson(`/api/my-projects/${enc(slug)}`),
  createMine: (body) => send('/api/my-projects', body),
  saveMine: (slug, body) => send(`/api/my-projects/${enc(slug)}`, body, 'PUT'),
  // Leaving the page: the request must outlive it.
  saveMineOnExit(slug, body) {
    fetch(`/api/my-projects/${enc(slug)}`, {
      method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => {});
  },
  deleteMine: (slug) => send(`/api/my-projects/${enc(slug)}`, {}, 'DELETE'),
  libraries: () => getJson('/api/libraries'),
  searchLibraries: (q) => getJson(`/api/libraries/search?q=${enc(q)}`),
  async installLibrary(name, version) {
    const out = await send('/api/libraries/install', { name, version });
    if (!out.ok) throw new Error(out.log || 'Install failed');
    return out;
  },
  where: (slug) => `backend/my-projects/${slug}/ on this computer`,
  trashNote: 'It is moved to backend/my-projects/.trash/ on this computer, so it can still be recovered by hand.',
};

// ---- online demo: static files + this browser's storage

const STORE = 'rel-simulator:my-projects';
const BOARD_NAMES = new Set(['uno', 'nano', 'mega', 'pico']);

// The online compiler answers like the local server's /api/compile. It may be
// asleep (free plan) or slow (little CPU), so the page says so after a few seconds.
async function compileOnline(body, onWait) {
  const slow = setTimeout(() => onWait?.('Compiling online… The online compiler sleeps when nobody uses it: the first compile can take a minute or two.'), 4000);
  const abort = new AbortController();
  const limit = setTimeout(() => abort.abort(), 300_000);
  try {
    const res = await fetch(`${compileUrl}/api/compile`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: abort.signal,
    });
    const out = await res.json().catch(() => null);
    if (out && typeof out.ok === 'boolean') return { ...out, online: true, title: out.ok ? undefined : res.ok ? 'Compilation failed' : 'Online compiler' };
    return { ok: false, title: 'Online compiler', log: `The online compiler answered HTTP ${res.status}. Try again in a minute.` };
  } catch (err) {
    const why = err.name === 'AbortError' ? 'it did not answer within 5 minutes' : 'it could not be reached';
    return {
      ok: false, title: 'Online compiler', unavailable: true,
      log: `The online compiler (${compileUrl}) did not compile the sketch: ${why}. Try again in a minute, or use the local version of the simulator (npm start in rel-simulator/).`,
    };
  } finally {
    clearTimeout(slow);
    clearTimeout(limit);
  }
}

function readStore() {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) || '{}');
    return all && typeof all === 'object' ? all : {};
  } catch {
    return {};
  }
}

function writeStore(all) {
  try {
    localStorage.setItem(STORE, JSON.stringify(all));
  } catch {
    throw new Error('This browser\'s storage is full: delete a project to make room.');
  }
}

function checkFiles(files) {
  if (!files || typeof files !== 'object') throw new Error('No project files given.');
  // An Arduino project has one .ino sketch; a MicroPython one has main.py instead (as in backend/server/my-projects.mjs).
  const sketches = Object.keys(files).filter((n) => n.endsWith('.ino')).length;
  if ('main.py' in files ? sketches !== 0 : sketches !== 1) {
    throw new Error('main.py' in files ? 'A MicroPython project has main.py and no .ino file.' : 'A project needs exactly one .ino file.');
  }
  if (typeof files['diagram.json'] !== 'string') throw new Error('A project needs a diagram.json.');
  return { ...files };
}

function cleanName(name) {
  const text = String(name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
  if (!text) throw new Error('Give the project a name.');
  return text;
}

const slugify = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'project';
const mainOf = (files) => Object.keys(files).find((n) => n.endsWith('.ino')) ?? ('main.py' in files ? 'main.py' : undefined);

const browser = {
  listProjects: () => getJson('/data/projects.json'),
  loadProject: (slug) => getJson(`/data/projects/${enc(slug)}.json`),
  sdcard: (slug) => getJson(`/data/projects/${enc(slug)}/sdcard.json`),
  // Firmware built in advance for exactly this code, board and RAM size, if there
  // is one; otherwise the online compiler, if the site has one.
  async compile({ files, board, project, fakeRamSize }, { onWait } = {}) {
    let key = null;
    try {
      key = await firmwareKey({ board, fakeRamSize, files });
    } catch {
      // no Web Crypto (a page not served over https): nothing can be matched
    }
    const res = key && await fetch(`/data/firmware/${key}.json`).catch(() => null);
    if (res?.ok) {
      const built = await res.json();
      return { ok: true, hex: built.hex, ms: 0, precompiled: true };
    }
    if (compileUrl) return compileOnline({ files, board, project, fakeRamSize }, onWait);
    const why = project
      ? `${LOCAL_ONLY}\n\nThe examples run here as they are. To run this one again, undo your changes to its code: ▾ → "Reset all files to the original".`
      : `${LOCAL_ONLY}\n\nA new project runs here until its code is changed. Your project is kept in this browser; to run it, open the local version and paste the code into a new project (in a blocks project, the Code Panel's Copy button copies the code).`;
    return { ok: false, unavailable: true, log: why };
  },
  async listMine() {
    return Object.entries(readStore())
      .map(([slug, p]) => ({ slug, name: p.meta.name, board: p.meta.board, editor: p.meta.editor ?? 'code', updated: p.meta.updated }))
      .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  },
  async loadMine(slug) {
    const p = readStore()[slug];
    if (!p) throw new Error('No such project');
    const { 'diagram.json': diagram, ...sources } = p.files;
    return { slug, meta: { ...p.meta, main: mainOf(sources) }, files: sources, diagram };
  },
  async createMine({ name, board, files, from, editor = 'code' }) {
    const all = readStore();
    const title = cleanName(name);
    if (!BOARD_NAMES.has(board)) throw new Error(`Unknown board "${board}".`);
    const checked = checkFiles(files);
    const base = slugify(title);
    let slug = base;
    for (let n = 2; all[slug]; n++) slug = `${base}-${n}`;
    const now = new Date().toISOString();
    all[slug] = {
      meta: { name: title, board, main: mainOf(checked), editor, created: now, updated: now, ...(from ? { copiedFrom: String(from).slice(0, 80) } : {}) },
      files: checked,
    };
    writeStore(all);
    return { slug };
  },
  async saveMine(slug, { files, name, board, editor }) {
    const all = readStore();
    const p = all[slug];
    if (!p) throw new Error('No such project.');
    p.files = checkFiles(files);
    if (name !== undefined) p.meta.name = cleanName(name);
    if (board !== undefined) {
      if (!BOARD_NAMES.has(board)) throw new Error(`Unknown board "${board}".`);
      p.meta.board = board;
    }
    if (editor !== undefined) p.meta.editor = editor;
    p.meta.main = mainOf(p.files);
    p.meta.updated = new Date().toISOString();
    writeStore(all);
    return { updated: p.meta.updated, name: p.meta.name, board: p.meta.board, editor: p.meta.editor ?? 'code' };
  },
  saveMineOnExit(slug, body) {
    browser.saveMine(slug, body).catch(() => {});
  },
  async deleteMine(slug) {
    const all = readStore();
    delete all[slug];
    writeStore(all);
    return { deleted: slug };
  },
  libraries: () => getJson('/data/libraries.json'),
  async searchLibraries() {
    throw new Error('Adding libraries needs the local version (npm start).');
  },
  async installLibrary() {
    throw new Error('Adding libraries needs the local version (npm start).');
  },
  where: () => 'this browser (online version)',
  trashNote: 'It is removed from this browser.',
};

export const backend = isStatic ? browser : server;
