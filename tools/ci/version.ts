import assert from 'node:assert/strict';

// Both policies compare numeric cores. Prereleases are routed separately.
export function parseVersion(value: unknown) {
  assert(typeof value === 'string', 'Expected a version string');
  // npm drops build metadata when registering a version. Git tags retain it.
  const registryVersion = value.replace(
    /\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$/,
    '',
  );
  const match =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*))?$/.exec(
      registryVersion,
    );
  assert(match, 'Invalid version');
  const [, major, minor, patch, prerelease] = match;
  const core = {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
  };
  assert(
    Object.values(core).every(Number.isSafeInteger),
    'Invalid numeric version',
  );
  assert(
    !prerelease?.split('.').some((part) => /^0\d+$/.test(part)),
    'Invalid prerelease',
  );
  return { ...core, prerelease, registryVersion };
}

export function compare(
  a: ReturnType<typeof parseVersion>,
  b: ReturnType<typeof parseVersion>,
) {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}
