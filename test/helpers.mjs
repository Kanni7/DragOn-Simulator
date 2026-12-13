// Shared helpers for project tests: compile a project from backend/projects/, run it,
// and interact with parts the way a person would.

import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSketch } from '../backend/server/compile.mjs';
import { loadProject, loadSdCard, projectLibraries } from '../backend/server/projects.mjs';
import { Simulation, fakeRamSize } from '../frontend/src/sim/simulation.mjs';
import { BOARDS } from '../frontend/src/sim/boards.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
// node --test runs each test file in its own process; compiles are queued only
// within a process, so each file gets its own build folder.
export const workDir = join(root, '.cache', 'test', basename(process.argv[1] ?? 'main', '.mjs'));

export async function buildProject(t, slug, patch) {
  const project = await loadProject(slug);
  assert.ok(project, `project ${slug} not found`);
  const sources = Object.fromEntries(Object.entries(project.files).filter(([name]) => name !== 'README.md'));
  const files = { ...sources, ...(patch?.(sources) ?? {}) };
  const diagram = JSON.parse(project.diagram);
  const boardPart = diagram.parts.find((p) => BOARDS[p.type]);
  const result = await compileSketch(files, {
    workDir, board: project.meta.board, libraries: await projectLibraries(slug), fakeRamSize: fakeRamSize(boardPart),
  });
  assert.ok(result.ok, result.log);
  t?.diagnostic(`${slug}: compiled in ${result.ms} ms`);
  return { project, hex: result.hex, diagram, sdFiles: await loadSdCard(slug) };
}

export function start({ hex, diagram, sdFiles }, options = {}) {
  const events = { leds: [], serial: '' };
  const sim = new Simulation({
    hex,
    diagram,
    sdFiles,
    onLedChange: (id, on, time) => events.leds.push({ id, on, time }),
    onSerial: (ch) => { events.serial += ch; },
    ...options,
  });
  assert.deepEqual(sim.warnings, [], 'diagram should have no warnings');
  return { sim, events };
}

// Run in 1 ms steps until `condition()` is true; fail after `maxMs`.
export function runUntil(sim, condition, maxMs, what = 'condition') {
  const end = sim.timeMs + maxMs;
  while (!condition()) {
    if (sim.timeMs >= end) assert.fail(`timed out after ${maxMs} ms waiting for ${what}`);
    sim.runFor(1);
  }
}

export function click(sim, id, holdMs = 80, afterMs = 80, extra = {}) {
  sim.input(id, { type: 'press', ...extra });
  sim.runFor(holdMs);
  sim.input(id, { type: 'release', ...extra });
  sim.runFor(afterMs);
}

export const near = (actual, expected, tolerance) => Math.abs(actual - expected) <= tolerance;
