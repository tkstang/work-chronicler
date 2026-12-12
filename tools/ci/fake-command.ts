#!/usr/bin/env node
// The test PATH contains only Node and links to this executable.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const {
  PATH: bin,
  FAIL,
  REGISTRY,
  NPM_VERSION,
  UPGRADED_VERSION,
} = process.env;
const command = basename(process.argv[1]!);
const args = process.argv.slice(2);
const call = [command, ...args].join(' ');
appendFileSync(join(bin!, 'calls'), `${basename(process.cwd())}: ${call}\n`);
if (FAIL && call.startsWith(FAIL)) process.exit(42);
if (command === 'npm') {
  const installed = join(bin!, 'installed');
  if (args[0] === 'view') console.log(REGISTRY);
  if (args[0] === 'install') writeFileSync(installed, '');
  if (args[0] === '--version') {
    console.log(existsSync(installed) ? UPGRADED_VERSION : NPM_VERSION);
  }
}
