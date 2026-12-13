// Bundles the browser UI (frontend/web/main.mjs + avr8js + wokwi-elements) into
// frontend/web/dist/app.js.
// The block editor (Blockly) is a separate chunk, loaded only when a blocks
// project is opened; its icons and sounds are copied to frontend/web/dist/blockly-media/
// so the page needs no internet.

import { build } from 'esbuild';
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const dist = `${root}frontend/web/dist`;

await rm(`${dist}/chunks`, { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: { app: 'frontend/web/main.mjs' },
  outdir: 'frontend/web/dist',
  chunkNames: 'chunks/[name]-[hash]',
  splitting: true,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  sourcemap: true,
  logLevel: 'warning',
});
await cp(`${root}node_modules/blockly/media`, `${dist}/blockly-media`, { recursive: true });
console.log('Built frontend/web/dist/app.js');
