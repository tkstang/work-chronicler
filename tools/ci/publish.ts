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
  `Expected a tag push for v${version} from package.json, received ${process.env.GITHUB_EVENT_NAME} on ${JSON.stringify(process.env.GITHUB_REF_NAME)}`,
);

// One successful registry read must establish absence. A failed lookup must
// never be interpreted as an unpublished version or permission to move latest.
let metadata: unknown = JSON.parse(
  run('npm', ['view', name, 'versions', 'dist-tags.latest', '--json'], {
    capture: true,
  }),
);
// npm 11 returns the object directly. npm 12 wraps it in a results array.
if (Array.isArray(metadata)) {
  assert(metadata.length === 1, 'Expected exactly one npm result');
  metadata = metadata[0];
}
assert(
  metadata && typeof metadata === 'object' && 'versions' in metadata,
  'Invalid npm metadata',
);
const { versions } = metadata;
assert(
  Array.isArray(versions) && versions.every((v) => typeof v === 'string'),
  'Invalid npm versions',
);
if (versions.includes(candidate.registryVersion)) {
  console.log(`${name}@${version} is already on npm, skipping publish`);
} else {
  const latest =
    'dist-tags.latest' in metadata ? metadata['dist-tags.latest'] : undefined;
  assert(
    typeof latest === 'string' && versions.includes(latest),
    'Missing current latest in npm versions',
  );
  const current = parseVersion(latest);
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
