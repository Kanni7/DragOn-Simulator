// Library Manager backend: lists the Arduino libraries installed for
// arduino-cli, searches the (locally cached) Arduino library index and
// installs a library on request. Installing downloads the library from the
// Arduino library index; listing and searching work offline.

import { execFile } from 'node:child_process';
import { findArduinoCli } from './compile.mjs';

// Libraries for the sandbox's own parts (I2C LCD, DHT22, NeoPixel), so sketches
// written for them compile out of the box (installed by npm run setup:arduino).
export const SANDBOX_LIBRARIES = [
  'LiquidCrystal I2C@1.1.2',
  'DHT sensor library@1.4.7',
  'Adafruit Unified Sensor@1.1.15',
  'Adafruit NeoPixel@1.15.6',
];

const LIB_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.+\-()]{0,79}$/;
const VERSION = /^\d+(\.\d+){0,3}([-+][A-Za-z0-9.]+)?$/;

function cli(args, timeout = 60_000) {
  return new Promise((resolve, reject) => {
    execFile(findArduinoCli(), args, { timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${stderr || stdout || error.message}`.trim().slice(0, 2000)));
      else resolve(stdout);
    });
  });
}

export async function installedLibraries() {
  const json = JSON.parse(await cli(['lib', 'list', '--format', 'json']));
  return (json.installed_libraries ?? []).map(({ library: l }) => ({
    name: l.name,
    version: l.version,
    author: l.author,
    sentence: l.sentence,
    includes: l.provides_includes ?? [],
    location: l.location,
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function searchLibraries(query) {
  const q = String(query ?? '').trim().slice(0, 60);
  if (q.length < 2) return [];
  const json = JSON.parse(await cli(['lib', 'search', q, '--format', 'json']));
  const lower = q.toLowerCase();
  // Exact and prefix name matches first, then the index order.
  const rank = (name) => (name.toLowerCase() === lower ? 0 : name.toLowerCase().startsWith(lower) ? 1 : name.toLowerCase().includes(lower) ? 2 : 3);
  return (json.libraries ?? [])
    .map((l) => ({ name: l.name, version: l.latest?.version, author: l.latest?.author, sentence: l.latest?.sentence }))
    .sort((a, b) => rank(a.name) - rank(b.name))
    .slice(0, 25);
}

export async function installLibrary(name, version) {
  if (typeof name !== 'string' || !LIB_NAME.test(name)) throw new Error('Invalid library name.');
  if (version !== undefined && version !== null && (typeof version !== 'string' || !VERSION.test(version))) throw new Error('Invalid version.');
  const spec = version ? `${name}@${version}` : name;
  const log = await cli(['lib', 'install', spec], 300_000);
  return { ok: true, log: log.trim() };
}
