// Installs the Arduino AVR core and the exact library versions the example
// projects need (read from backend/projects/*/project.json), plus the libraries for
// the sandbox's parts. Safe to run again.
//
//   npm run setup:arduino

import { execFileSync } from 'node:child_process';
import { findArduinoCli } from '../server/compile.mjs';
import { listProjects } from '../server/projects.mjs';
import { SANDBOX_LIBRARIES } from '../server/libraries.mjs';

const cli = findArduinoCli();
const runCli = (...args) => {
  console.log(`> arduino-cli ${args.join(' ')}`);
  execFileSync(cli, args, { stdio: 'inherit' });
};

const libraries = [...new Set([...(await listProjects()).flatMap((p) => p.libraries ?? []), ...SANDBOX_LIBRARIES])].sort();
runCli('core', 'update-index');
runCli('lib', 'update-index');
runCli('core', 'install', 'arduino:avr@1.8.8');
if (libraries.length) runCli('lib', 'install', ...libraries);
console.log(`\nReady: arduino:avr@1.8.8 and ${libraries.join(', ')}`);
