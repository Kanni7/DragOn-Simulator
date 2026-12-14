// Builds the firmware the online demo runs (it has no compiler): every example
// project, and the starter sketch of a new project (code and blocks) for each
// board. Writes backend/prebuilt/firmware/<key>.json (see frontend/src/firmware-key.mjs)
// and backend/prebuilt/libraries.json, the libraries listed in the demo's Library Manager.
//
// Needs arduino-cli with the setup from npm run setup:arduino. Run it after
// changing an example or the starters, and commit backend/prebuilt/:
//
//   npm run prebuild:firmware

import Blockly from 'blockly/core';
import 'blockly/blocks';
import * as En from 'blockly/msg/en';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSketch } from '../server/compile.mjs';
import { installedLibraries, SANDBOX_LIBRARIES } from '../server/libraries.mjs';
import { listProjects, loadProject, projectLibraries } from '../server/projects.mjs';
import { defineArduinoBlocks, starterBlocks } from '../../frontend/src/blocks/blocks.mjs';
import { codeFromBlocks, createArduinoGenerator } from '../../frontend/src/blocks/generator.mjs';
import { firmwareKey, SOURCE_FILE } from '../../frontend/src/firmware-key.mjs';
import { fakeRamSize } from '../../frontend/src/sim/simulation.mjs';
import { BOARD_KEYS, newSketch } from '../../frontend/web/catalog.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const out = join(root, 'backend', 'prebuilt');
const workDir = join(root, '.cache', 'prebuild');

Blockly.setLocale(En);
defineArduinoBlocks(Blockly);
const blocksCode = codeFromBlocks(Blockly, createArduinoGenerator(Blockly), starterBlocks());

const jobs = [];
for (const { slug } of await listProjects()) {
  const project = await loadProject(slug);
  const boardPart = JSON.parse(project.diagram).parts.find((p) => BOARD_KEYS[p.type]);
  if ((BOARD_KEYS[boardPart?.type] ?? project.meta.board) === 'pico') continue;   // MicroPython: nothing to compile
  jobs.push({
    label: `example ${slug}`,
    board: BOARD_KEYS[boardPart?.type] ?? project.meta.board ?? 'uno',
    fakeRamSize: fakeRamSize(boardPart),
    files: Object.fromEntries(Object.entries(project.files).filter(([name]) => SOURCE_FILE.test(name))),
    libraries: await projectLibraries(slug),
  });
}
for (const board of ['uno', 'nano', 'mega']) {
  jobs.push({ label: `new code project (${board})`, board, fakeRamSize: 0, files: { 'sketch.ino': newSketch() }, libraries: [] });
  jobs.push({ label: `new blocks project (${board})`, board, fakeRamSize: 0, files: { 'sketch.ino': blocksCode }, libraries: [] });
}

await rm(join(out, 'firmware'), { recursive: true, force: true });
await mkdir(join(out, 'firmware'), { recursive: true });
const index = [];
let failed = 0;
for (const job of jobs) {
  const result = await compileSketch(job.files, { workDir, board: job.board, libraries: job.libraries, fakeRamSize: job.fakeRamSize });
  if (!result.ok) {
    failed++;
    console.error(`FAILED ${job.label}\n${result.log}\n`);
    continue;
  }
  const key = await firmwareKey(job);
  await writeFile(join(out, 'firmware', `${key}.json`), `${JSON.stringify({ label: job.label, board: job.board, fakeRamSize: job.fakeRamSize, hex: result.hex })}\n`);
  index.push({ key, label: job.label, board: job.board });
  console.log(`${job.label}: ${key} (${result.ms} ms)`);
}
await writeFile(join(out, 'firmware', 'index.json'), `${JSON.stringify(index, null, 2)}\n`);

// Only the libraries the simulator itself needs, without where they are installed on this computer.
const wanted = new Set([...(await listProjects()).flatMap((p) => p.libraries ?? []), ...SANDBOX_LIBRARIES].map((l) => l.split('@')[0]));
const libraries = (await installedLibraries())
  .filter((l) => wanted.has(l.name))
  .map(({ name, version, author, sentence, includes }) => ({ name, version, author, sentence, includes }));
await writeFile(join(out, 'libraries.json'), `${JSON.stringify(libraries, null, 2)}\n`);

console.log(`\n${index.length} firmware files and ${libraries.length} libraries in prebuilt/`);
if (failed) {
  console.error(`${failed} sketch(es) failed to compile`);
  process.exitCode = 1;
}
