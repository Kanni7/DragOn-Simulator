// Bundles the browser UI (web/main.mjs + avr8js + wokwi-elements) into web/dist/app.js.

import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

await build({
  absWorkingDir: root,
  entryPoints: ['web/main.mjs'],
  outfile: 'web/dist/app.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  sourcemap: true,
  logLevel: 'warning',
});
console.log('Built web/dist/app.js');
