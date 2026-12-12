import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { run } from './run.ts';
import { compare, parseVersion } from './version.ts';

const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'));
assert(name === 'work-chronicler', 'Unexpected package name');
const candidate = parseVersion(version);
assert(
  process.env.GITHUB_EVENT_NAME === 'push' &&
    process.env.GITHUB_REF === `refs/tags/v${version}` &&
    process.env.GITHUB_REF_NAME === `v${version}`,
  'Expected a tag push matching the package.json version',
);

// One successful registry read must establish absence. A failed lookup must
// never be interpreted as an unpublished version or permission to move latest.
const metadata = JSON.parse(
  run('npm', ['view', name, 'versions', 'dist-tags.latest', '--json'], {
    capture: true,
  }),
);
const versions: unknown = metadata.versions;
assert(
  Array.isArray(versions) && versions.every((v) => typeof v === 'string'),
  'Invalid npm versions',
);
if (versions.includes(candidate.registryVersion)) {
  console.log(`${name}@${version} is already on npm, skipping publish`);
} else {
  const latest: unknown = metadata['dist-tags.latest'];
  const current = parseVersion(latest);
  assert(
    typeof latest === 'string' && versions.includes(latest),
    'Missing current latest in npm versions',
  );
  const tag = candidate.prerelease
    ? 'next'
    : compare(candidate, current) < 0
      ? 'backport'
      : 'latest';
  console.log(
    `Publishing ${name}@${version} with dist-tag ${tag} (current latest: ${latest})`,
  );
  run('npm', ['publish', '--access', 'public', '--provenance', '--tag', tag]);
}
