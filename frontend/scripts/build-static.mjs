// Builds the online demo: a static site in frontend/site/ that Vercel (vercel.json) or
// any static host serves. No compiler is needed here: the examples and the
// starter sketches run from the firmware in backend/prebuilt/ (npm run prebuild:firmware),
// and your projects are kept in the browser. Changed code is compiled by the
// online compiler at COMPILE_URL (backend/server/compile-service.mjs, e.g. on Render);
// without one, the page says that compiling needs the local version (npm start).
//
//   npm run build:static
//   COMPILE_URL=https://rel-simulator-compiler.onrender.com npm run build:static

import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listProjects, loadProject, loadSdCard } from '../../backend/server/projects.mjs';
import { firmwareKey, SOURCE_FILE } from '../src/firmware-key.mjs';
import { fakeRamSize } from '../src/sim/simulation.mjs';
import { BOARD_KEYS } from '../web/catalog.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const site = join(root, 'frontend', 'site');
const data = join(site, 'data');

await import('./build.mjs');

await rm(site, { recursive: true, force: true });
await mkdir(join(data, 'projects'), { recursive: true });

// The page: index.html marked as the online demo (frontend/web/backend.mjs), the stylesheet and the bundle.
const html = await readFile(join(root, 'frontend', 'web', 'index.html'), 'utf8');
const compileUrl = (process.env.COMPILE_URL ?? '').trim().replace(/\/+$/, '');
if (compileUrl && !/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(compileUrl)) throw new Error(`COMPILE_URL must look like https://name.onrender.com, got "${compileUrl}"`);
const metas = `<meta name="rel-static" content="1">\n  ${compileUrl ? `<meta name="rel-compile-url" content="${compileUrl}">\n  ` : ''}`;
const marked = html.replace('<meta name="viewport"', `${metas}<meta name="viewport"`);
if (marked === html) throw new Error('index.html: no viewport meta tag to put the demo marker after');
await writeFile(join(site, 'index.html'), marked);
await cp(join(root, 'frontend', 'web', 'style.css'), join(site, 'style.css'));
await cp(join(root, 'frontend', 'web', 'features.html'), join(site, 'features.html'));
await cp(join(root, 'frontend', 'web', 'dist'), join(site, 'dist'), { recursive: true, filter: (src) => !src.endsWith('.map') });
// The Raspberry Pi Pico's MicroPython firmware and boot ROM, with their licences (see its README.md).
await cp(join(root, 'frontend', 'web', 'firmware'), join(site, 'firmware'), { recursive: true });

const writeJson = async (file, value) => {
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, JSON.stringify(value));
};

// Example projects, as the local server's /api/projects answers.
const projects = await listProjects();
await writeJson(join(data, 'projects.json'), projects);
const keys = [];
for (const { slug } of projects) {
  const project = await loadProject(slug);
  await writeJson(join(data, 'projects', `${slug}.json`), project);
  const sd = await loadSdCard(slug);
  if (sd) {
    await writeJson(join(data, 'projects', slug, 'sdcard.json'), {
      dirs: sd.dirs, files: sd.files.map((f) => ({ path: f.path, base64: f.data.toString('base64') })),
    });
  }
  const boardPart = JSON.parse(project.diagram).parts.find((p) => BOARD_KEYS[p.type]);
  if ((BOARD_KEYS[boardPart?.type] ?? project.meta.board) === 'pico') continue;   // MicroPython runs in the page: no firmware to build
  const files = Object.fromEntries(Object.entries(project.files).filter(([name]) => SOURCE_FILE.test(name)));
  keys.push({ slug, key: await firmwareKey({ board: BOARD_KEYS[boardPart?.type] ?? project.meta.board ?? 'uno', fakeRamSize: fakeRamSize(boardPart), files }) });
}

// Firmware built in advance, and the Library Manager's list.
const prebuilt = join(root, 'backend', 'prebuilt');
const firmware = (await readdir(join(prebuilt, 'firmware')).catch(() => [])).filter((n) => /^[0-9a-f]{32}\.json$/.test(n));
await mkdir(join(data, 'firmware'), { recursive: true });
for (const name of firmware) await cp(join(prebuilt, 'firmware', name), join(data, 'firmware', name));
await cp(join(prebuilt, 'libraries.json'), join(data, 'libraries.json')).catch(() => writeJson(join(data, 'libraries.json'), []));

const have = new Set(firmware.map((n) => n.slice(0, -5)));
const stale = keys.filter(({ key }) => !have.has(key)).map(({ slug }) => slug);
console.log(`Built frontend/site/: ${projects.length} examples, ${firmware.length} firmware files, ${compileUrl ? `online compiler ${compileUrl}` : 'no online compiler (COMPILE_URL not set)'}`);
if (stale.length) {
  console.warn(`Warning: no firmware built for the current code of ${stale.join(', ')}: they will not run online.`
    + ' Run npm run prebuild:firmware (needs arduino-cli) and commit backend/prebuilt/.');
}
