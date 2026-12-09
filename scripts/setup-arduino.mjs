// Installs the Arduino AVR core and the exact library versions the example
// projects need (read from projects/*/project.json), plus the libraries for
// the sandbox's parts. Safe to run again.
//
//   npm run setup:arduino

import { execFileSync } from 'node:child_process';
import { findArduinoCli } from '../server/compile.mjs';
import { listProjects } from '../server/projects.mjs';

const cli = findArduinoCli();
const runCli = (...args) => {
  console.log(`> arduino-cli ${args.join(' ')}`);
  execFileSync(cli, args, { stdio: 'inherit' });
};

// Libraries for the sandbox's own parts (I2C LCD, DHT22, NeoPixel), so sketches
// written for them compile out of the box.
const SANDBOX_LIBRARIES = [
  'LiquidCrystal I2C@1.1.2',
  'DHT sensor library@1.4.7',
  'Adafruit Unified Sensor@1.1.15',
  'Adafruit NeoPixel@1.15.6',
];
const libraries = [...new Set([...(await listProjects()).flatMap((p) => p.libraries ?? []), ...SANDBOX_LIBRARIES])].sort();
runCli('core', 'update-index');
runCli('core', 'install', 'arduino:avr@1.8.8');
if (libraries.length) runCli('lib', 'install', ...libraries);
console.log(`\nReady: arduino:avr@1.8.8 and ${libraries.join(', ')}`);
