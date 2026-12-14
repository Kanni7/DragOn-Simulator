// Compiles every example and an empty sketch for each board once, into the
// online compiler's build folder (backend/server/compile-service.mjs), so its first
// compiles reuse the built Arduino core and libraries. Run while building the
// container image (backend/Dockerfile), after npm run setup:arduino.
//
// Uses no npm packages: the image has only Node, arduino-cli and these files.

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSketch } from '../server/compile.mjs';
import { listProjects, loadProject, projectLibraries } from '../server/projects.mjs';
import { BOARD_KEYS, newSketch } from '../../frontend/web/catalog.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const workDir = join(root, '.cache', 'service');   // as in backend/server/compile-service.mjs
const SOURCE = /\.(ino|h|hpp|c|cpp)$/;

const jobs = ['uno', 'nano', 'mega'].map((board) => ({ label: `new sketch (${board})`, board, fakeRamSize: 0, files: { 'sketch.ino': newSketch() }, libraries: [] }));
for (const { slug } of await listProjects()) {
  const project = await loadProject(slug);
  const boardPart = JSON.parse(project.diagram).parts.find((p) => BOARD_KEYS[p.type]);
  if ((BOARD_KEYS[boardPart?.type] ?? project.meta.board) === 'pico') continue;   // MicroPython: nothing to compile
  const ram = Number(boardPart?.attrs?.__fakeRamSize);
  jobs.push({
    label: slug,
    board: BOARD_KEYS[boardPart?.type] ?? project.meta.board ?? 'uno',
    fakeRamSize: Number.isFinite(ram) && ram > 0 ? Math.min(Math.floor(ram), 0xfe00) : 0,
    files: Object.fromEntries(Object.entries(project.files).filter(([name]) => SOURCE.test(name))),
    libraries: await projectLibraries(slug),
  });
}

let failed = 0;
for (const job of jobs) {
  const result = await compileSketch(job.files, { workDir, board: job.board, libraries: job.libraries, fakeRamSize: job.fakeRamSize });
  console.log(`${result.ok ? 'ok    ' : 'FAILED'} ${job.label} (${result.ms ?? 0} ms)`);
  if (!result.ok) {
    failed++;
    console.log(result.log);
  }
}
if (failed) {
  console.error(`${failed} of ${jobs.length} sketches failed to compile`);
  process.exitCode = 1;
}
