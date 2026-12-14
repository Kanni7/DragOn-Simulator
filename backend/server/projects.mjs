// Loads the example projects in projects/<slug>/: project.json, the sketch
// files listed by extension, and diagram.json.

import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectsDir = fileURLToPath(new URL('../projects', import.meta.url));
const SOURCE = /\.(ino|h|hpp|c|cpp|py)$/;
const isProjectFile = (name) => SOURCE.test(name) || name === 'README.md';
const SLUG = /^[a-z0-9-]+$/;

export async function listProjects() {
  const out = [];
  for (const entry of await readdir(projectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !SLUG.test(entry.name)) continue;
    try {
      const meta = JSON.parse(await readFile(join(projectsDir, entry.name, 'project.json'), 'utf8'));
      out.push({ slug: entry.name, ...meta });
    } catch {
      // folders without a project.json are ignored
    }
  }
  return out.sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name));
}

export async function loadProject(slug) {
  if (!SLUG.test(slug)) return null;
  const dir = join(projectsDir, slug);
  let meta;
  try {
    meta = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'));
  } catch {
    return null;
  }
  const names = (await readdir(dir)).filter(isProjectFile);
  // Main .ino first, then README.md, then headers and sources alphabetically.
  const rank = (n) => (n === meta.main ? 0 : n === 'README.md' ? 1 : 2);
  names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const files = {};
  for (const name of names) files[name] = await readFile(join(dir, name), 'utf8');
  const diagram = await readFile(join(dir, 'diagram.json'), 'utf8');
  return { slug, meta, files, diagram };
}

// A project's own library folder (project.json "localLibraries"), as an absolute path.
export async function projectLibraries(slug) {
  const project = await loadProject(slug);
  const folder = project?.meta.localLibraries;
  if (!folder) return [];
  const dir = join(projectsDir, slug, folder);
  if (!dir.startsWith(join(projectsDir, slug) + sep)) return [];
  return (await stat(dir).catch(() => null))?.isDirectory() ? [dir] : [];
}

// Files for the project's microSD card (project.json "sdcard"):
// { files: [{ path: 'system/icons/standard/app32.bmp', data: Buffer }], dirs: [...] }.
export async function loadSdCard(slug) {
  const project = await loadProject(slug);
  const sd = project?.meta.sdcard;
  if (!sd?.folder) return null;
  const root = join(projectsDir, slug, sd.folder);
  if (!root.startsWith(join(projectsDir, slug) + sep)) return null;
  const files = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push({ path: relative(root, full).split(sep).join('/'), data: await readFile(full) });
    }
  };
  await walk(root);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, dirs: sd.emptyFolders ?? [] };
}
