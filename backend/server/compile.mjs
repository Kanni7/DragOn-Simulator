// Compiles an Arduino sketch (one .ino plus optional .h/.cpp files) to an
// Intel HEX file with arduino-cli. Builds are cached per project so
// incremental compiles stay fast, and compiles in one work dir are serialized.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_SOURCE_BYTES = 500_000;
const COMPILE_TIMEOUT_MS = 240_000;
const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(ino|h|hpp|c|cpp)$/;

export const FQBN = { uno: 'arduino:avr:uno', nano: 'arduino:avr:nano', mega: 'arduino:avr:mega:cpu=atmega2560' };

export function findArduinoCli() {
  if (process.env.ARDUINO_CLI) return process.env.ARDUINO_CLI;
  const windowsDefault = 'C:\\Program Files\\Arduino CLI\\arduino-cli.exe';
  if (process.platform === 'win32' && existsSync(windowsDefault)) return windowsDefault;
  return 'arduino-cli';
}

function run(file, args, timeout) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, error, stdout, stderr });
    });
  });
}

// Accepts a single sketch string, or { "name.ino": "...", "x.h": "..." }.
function normalizeFiles(input) {
  const files = typeof input === 'string' ? { 'sketch.ino': input } : input;
  if (!files || typeof files !== 'object') throw new Error('No sketch files given.');
  const names = Object.keys(files);
  let total = 0;
  for (const name of names) {
    if (!FILE_NAME.test(name)) throw new Error(`Unsupported file name "${name}".`);
    if (typeof files[name] !== 'string') throw new Error(`File "${name}" must be text.`);
    total += Buffer.byteLength(files[name]);
  }
  if (total > MAX_SOURCE_BYTES) throw new Error('Sketch is larger than 500 KB.');
  const inos = names.filter((n) => n.endsWith('.ino'));
  if (inos.length !== 1) throw new Error(`Expected exactly one .ino file, got ${inos.length}.`);
  // arduino-cli requires the main .ino to match its folder name ("sketch").
  const out = {};
  for (const name of names) out[name === inos[0] ? 'sketch.ino' : name] = files[name];
  return { files: out, main: inos[0] };
}

const queues = new Map();

// libraries: extra library folders (a project's own libraries/ folder).
// fakeRamSize: Wokwi's "__fakeRamSize" board attribute. The firmware is linked with its
// stack at the top of that much data memory (avr-libc's startup code loads SP from
// __stack), and arduino-cli's RAM size check is raised to match.
export function compileSketch(input, { workDir, board = 'uno', cli = findArduinoCli(), libraries = [], fakeRamSize = 0 }) {
  const previous = queues.get(workDir) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => compileNow(input, { workDir, board, cli, libraries, fakeRamSize }));
  queues.set(workDir, next);
  return next;
}

const DATA_START = { uno: 0x100, nano: 0x100, mega: 0x200 };

async function compileNow(input, { workDir, board, cli, libraries, fakeRamSize }) {
  let files;
  let main;
  try {
    ({ files, main } = normalizeFiles(input));
  } catch (err) {
    return { ok: false, log: err.message };
  }
  const fqbn = FQBN[board];
  if (!fqbn) return { ok: false, log: `Unknown board "${board}".` };
  const fakeRam = Number.isInteger(fakeRamSize) && fakeRamSize > 0 ? Math.min(fakeRamSize, 0xfe00) : 0;
  const extra = [];
  for (const dir of libraries) extra.push('--libraries', dir);
  if (fakeRam) {
    const stack = 0x800000 + DATA_START[board] + fakeRam - 1;
    extra.push('--build-property', `compiler.c.elf.extra_flags=-Wl,--defsym=__stack=0x${stack.toString(16)}`);
    extra.push('--build-property', `upload.maximum_data_size=${fakeRam}`);
  }

  // One build folder per (board, file set, options), so stale objects never leak between projects.
  const key = createHash('sha1').update(`${fqbn}\n${Object.keys(files).sort().join('\n')}\n${extra.join(' ')}`).digest('hex').slice(0, 10);
  const sketchDir = join(workDir, `sketch-${key}`, 'sketch');
  const buildDir = join(workDir, `build-${key}`);
  await rm(sketchDir, { recursive: true, force: true });
  await mkdir(sketchDir, { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(join(sketchDir, name), text);
  const hexPath = join(buildDir, 'sketch.ino.hex');
  await rm(hexPath, { force: true });

  const started = Date.now();
  const result = await run(cli, ['compile', '--no-color', '--fqbn', fqbn, '--build-path', buildDir, ...extra, sketchDir], COMPILE_TIMEOUT_MS);
  const ms = Date.now() - started;
  const log = `${result.stdout}${result.stderr}`.replaceAll(join(sketchDir, 'sketch.ino'), main).replaceAll(sketchDir, 'sketch').trim();

  if (result.error?.code === 'ENOENT') {
    return { ok: false, ms, log: `arduino-cli was not found (${cli}). Install it or set ARDUINO_CLI.` };
  }
  if (result.code !== 0) return { ok: false, ms, log: log || `arduino-cli exited with code ${result.code}` };
  try {
    return { ok: true, ms, log, hex: await readFile(hexPath, 'utf8') };
  } catch {
    return { ok: false, ms, log: `${log}\nCompile succeeded but no HEX file was produced.` };
  }
}
