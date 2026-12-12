import assert from 'node:assert/strict';

import { run } from './run.ts';
import { compare, parseVersion } from './version.ts';

function npmVersion() {
  return run('npm', ['--version'], { capture: true });
}

function supportsPublishing(version: string) {
  const parsed = parseVersion(version);
  return !parsed.prerelease && compare(parsed, parseVersion('11.5.1')) >= 0;
}

let version = npmVersion();
if (!supportsPublishing(version)) {
  run('npm', ['install', '--global', 'npm@11']);
  version = npmVersion();
  assert(supportsPublishing(version), 'npm 11.5.1 or later required');
}
console.log(`Using npm ${version}`);
