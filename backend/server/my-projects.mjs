// The user's own sandbox projects, stored on disk in my-projects/<slug>/:
// project.json (name, board, main file, editor), the sketch files (or main.py for a
// MicroPython board) and diagram.json;
// a blocks project also has blocks.json (the blocks), from which its sketch is made.
// Deleted projects are moved to my-projects/.trash/, never erased.

import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const myProjectsDir = process.env.REL_MY_PROJECTS
  ?? fileURLToPath(new URL('../my-projects', import.meta.url));

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\.(ino|h|hpp|c|cpp|py)$/;
const EXTRA_FILES = new Set(['README.md', 'diagram.json', 'blocks.json']);
const BOARDS = new Set(['uno', 'nano', 'mega', 'pico']);
const MICROPYTHON_BOARDS = new Set(['pico']);   // programmed with main.py, not an Arduino sketch
const EDITORS = new Set(['code', 'blocks']);   // write C++, or drag blocks
const MAX_FILES = 40;
const MAX_BYTES = 1_000_000;

export const isMySlug = (slug) => typeof slug === 'string' && SLUG.test(slug);
// The file that runs: the sketch's .ino, or main.py on a MicroPython board.
export const mainFileOf = (files) => Object.keys(files).find((n) => n.endsWith('.ino')) ?? ('main.py' in files ? 'main.py' : undefined);
const isFileName = (name) => FILE_NAME.test(name) || EXTRA_FILES.has(name);

function cleanName(name) {
  const text = String(name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
  if (!text) throw new Error('Give the project a name.');
  return text;
}

// { "sketch.ino": "...", "diagram.json": "..." } -> checked copy.
function cleanFiles(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('No project files given.');
  const names = Object.keys(files);
  if (names.length > MAX_FILES) throw new Error(`A project can have at most ${MAX_FILES} files.`);
  let bytes = 0;
  const out = {};
  for (const name of names) {
    if (!isFileName(name)) throw new Error(`Unsupported file name "${name}" (use letters, digits, _ . - and .ino/.h/.cpp/.c/.py).`);
    if (typeof files[name] !== 'string') throw new Error(`File "${name}" must be text.`);
    bytes += Buffer.byteLength(files[name]);
    out[name] = files[name];
  }
  if (bytes > MAX_BYTES) throw new Error('The project is larger than 1 MB.');
  const sketches = names.filter((n) => n.endsWith('.ino')).length;
  if ('main.py' in out ? sketches !== 0 : sketches !== 1) {
    throw new Error('main.py' in out ? 'A MicroPython project has main.py and no .ino file.' : 'A project needs exactly one .ino file.');
  }
  if (typeof out['diagram.json'] !== 'string') throw new Error('A project needs a diagram.json.');
  return out;
}

// A MicroPython board runs main.py; an Arduino board runs the .ino sketch.
function checkBoardFiles(board, files) {
  const python = 'main.py' in files;
  if (MICROPYTHON_BOARDS.has(board) !== python) {
    throw new Error(python ? `main.py needs a MicroPython board, not "${board}".` : `The "${board}" board runs main.py, not an Arduino sketch.`);
  }
}

function slugify(name) {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return base || 'project';
}

async function exists(path) {
  return !!(await stat(path).catch(() => null));
}

async function readMeta(slug) {
  try {
    return JSON.parse(await readFile(join(myProjectsDir, slug, 'project.json'), 'utf8'));
  } catch {
    return null;
  }
}

export async function listMyProjects() {
  await mkdir(myProjectsDir, { recursive: true });
  const out = [];
  for (const entry of await readdir(myProjectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !SLUG.test(entry.name)) continue;
    const meta = await readMeta(entry.name);
    if (meta) out.push({ slug: entry.name, name: meta.name, board: meta.board, editor: meta.editor ?? 'code', updated: meta.updated });
  }
  return out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}

export async function loadMyProject(slug) {
  if (!isMySlug(slug)) return null;
  const dir = join(myProjectsDir, slug);
  const meta = await readMeta(slug);
  if (!meta) return null;
  const files = {};
  for (const name of (await readdir(dir)).sort()) {
    if (name === 'project.json' || !isFileName(name)) continue;
    files[name] = await readFile(join(dir, name), 'utf8');
  }
  const { 'diagram.json': diagram = '{ "version": 1, "parts": [], "connections": [] }\n', ...sources } = files;
  return { slug, meta: { ...meta, main: mainFileOf(sources) ?? meta.main }, files: sources, diagram };
}

async function writeProject(slug, meta, files) {
  const dir = join(myProjectsDir, slug);
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(dir)) {
    if (name !== 'project.json' && isFileName(name) && !(name in files)) await rm(join(dir, name), { force: true });
  }
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  await writeFile(join(dir, 'project.json'), `${JSON.stringify(meta, null, 2)}\n`);
}

// body: { name, board, files, editor? } -> { slug }
export async function createMyProject({ name, board, files, from, editor = 'code' } = {}) {
  const cleanTitle = cleanName(name);
  if (!BOARDS.has(board)) throw new Error(`Unknown board "${board}".`);
  if (!EDITORS.has(editor)) throw new Error(`Unknown editor "${editor}".`);
  const checked = cleanFiles(files);
  checkBoardFiles(board, checked);
  await mkdir(myProjectsDir, { recursive: true });
  const base = slugify(cleanTitle);
  let slug = base;
  for (let n = 2; await exists(join(myProjectsDir, slug)); n++) slug = `${base}-${n}`;
  const now = new Date().toISOString();
  const meta = {
    name: cleanTitle,
    board,
    main: mainFileOf(checked),
    editor,
    created: now,
    updated: now,
    ...(typeof from === 'string' && from ? { copiedFrom: from.slice(0, 80) } : {}),
  };
  await writeProject(slug, meta, checked);
  return { slug };
}

// body: { files, name?, board?, editor? } -> { updated }
export async function saveMyProject(slug, { files, name, board, editor } = {}) {
  if (!isMySlug(slug)) throw new Error('No such project.');
  const meta = await readMeta(slug);
  if (!meta) throw new Error('No such project.');
  const checked = cleanFiles(files);
  if (name !== undefined) meta.name = cleanName(name);
  if (board !== undefined) {
    if (!BOARDS.has(board)) throw new Error(`Unknown board "${board}".`);
    meta.board = board;
  }
  if (editor !== undefined) {
    if (!EDITORS.has(editor)) throw new Error(`Unknown editor "${editor}".`);
    meta.editor = editor;
  }
  checkBoardFiles(meta.board, checked);
  meta.main = mainFileOf(checked);
  meta.updated = new Date().toISOString();
  await writeProject(slug, meta, checked);
  return { updated: meta.updated, name: meta.name, board: meta.board, editor: meta.editor ?? 'code' };
}

export async function deleteMyProject(slug) {
  if (!isMySlug(slug) || !(await readMeta(slug))) throw new Error('No such project.');
  const trash = join(myProjectsDir, '.trash');
  await mkdir(trash, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await rename(join(myProjectsDir, slug), join(trash, `${slug}-${stamp}`));
  return { deleted: slug };
}
