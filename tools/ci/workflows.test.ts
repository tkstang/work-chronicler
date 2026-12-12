import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, onTestFinished } from 'vitest';

function invoke(script: string, env: NodeJS.ProcessEnv, version = '1.10.0') {
  const bin = mkdtempSync(join(tmpdir(), 'workflow-'));
  onTestFinished(() => rmSync(bin, { recursive: true, force: true }));
  const cwd = join(bin, 'repo');
  mkdirSync(join(cwd, 'docs'), { recursive: true });
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({ name: 'work-chronicler', version }),
  );
  writeFileSync(join(bin, 'calls'), '');
  symlinkSync(process.execPath, join(bin, 'node'));
  for (const name of ['npm', 'git', 'oat', 'pnpm']) {
    symlinkSync(join(import.meta.dirname, 'fake-command.ts'), join(bin, name));
  }
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, script)],
    {
      cwd,
      encoding: 'utf8',
      env: { ...env, PATH: bin },
    },
  );
  if (result.error) throw result.error;
  return {
    ...result,
    calls: readFileSync(join(bin, 'calls'), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean),
  };
}

const view = 'repo: npm view work-chronicler versions dist-tags.latest --json';
const publish = 'repo: npm publish --access public --provenance --tag';
const metadata = {
  versions: ['1.9.1', '1.8.0'],
  'dist-tags.latest': '1.9.1',
};

function release(version: string, overrides: NodeJS.ProcessEnv = {}) {
  return invoke(
    'publish.ts',
    {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF_NAME: `v${version}`,
      GITHUB_REF: `refs/tags/v${version}`,
      REGISTRY: JSON.stringify(metadata),
      ...overrides,
    },
    version,
  );
}

it.each([
  ['1.10.0', 'latest'],
  ['1.9.0', 'backport'],
  ['0.12.1', 'backport'],
  ['1.8.1-rc.1', 'next'],
])('publishes %s under %s', (version, tag) => {
  const result = release(version);
  expect(result.status, result.stderr).toBe(0);
  expect(result.calls).toEqual([view, `${publish} ${tag}`]);
});

it('uses the single result returned by npm 12 for dist-tag selection', () => {
  const result = release('1.9.0', { REGISTRY: JSON.stringify([metadata]) });
  expect(result.status, result.stderr).toBe(0);
  expect(result.calls).toEqual([view, `${publish} backport`]);
});

it.each(['1.8.0', '1.8.0+build.7'])(
  'allows a GitHub Release retry for published %s',
  (version) => {
    const result = release(version);
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls).toEqual([view]);
  },
);

it.each([
  { GITHUB_EVENT_NAME: 'pull_request' },
  { GITHUB_REF: 'refs/heads/v1.10.0' },
  { GITHUB_REF_NAME: 'v1.10.1', GITHUB_REF: 'refs/tags/v1.10.1' },
])('rejects a nonmatching release context before npm access (%j)', (env) => {
  const result = release('1.10.0', env);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Expected a tag push');
  expect(result.calls).toEqual([]);
});

it.each([
  { FAIL: 'npm view' },
  { REGISTRY: 'not JSON' },
  { REGISTRY: JSON.stringify([metadata, metadata]) },
  { REGISTRY: '{"versions":["1.0.0"]}' },
  { REGISTRY: '{"versions":["bad"],"dist-tags.latest":"bad"}' },
  { REGISTRY: '{"versions":[],"dist-tags.latest":"1.0.0"}' },
])('stops before publishing when registry state is uncertain (%j)', (env) => {
  const result = release('1.10.0', env);
  expect(result.status).toBe(1);
  expect(result.calls).toEqual([view]);
});

it('fails the release job if npm publish fails', () => {
  const result = release('1.10.0', { FAIL: 'npm publish' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('npm publish failed (42)');
});

it.each(['11.5.1', '12.0.0'])('keeps compatible npm %s', (NPM_VERSION) => {
  const result = invoke('ensure-npm.ts', { NPM_VERSION });
  expect(result.status, result.stderr).toBe(0);
  expect(result.calls).toEqual(['repo: npm --version']);
});

it.each([
  ['11.20.0', 0],
  ['11.5.0', 1],
] as const)(
  'checks npm again after upgrading to %s',
  (UPGRADED_VERSION, status) => {
    const result = invoke('ensure-npm.ts', {
      NPM_VERSION: '11.5.0',
      UPGRADED_VERSION,
    });
    expect(result.status, result.stderr).toBe(status);
    expect(result.calls).toEqual([
      'repo: npm --version',
      'repo: npm install --global npm@11',
      'repo: npm --version',
    ]);
  },
);

const docs = {
  DOCS_ROOT: 'docs',
  DOCS_CONTENT: 'docs/pages',
  DOCS_BUILD_SCRIPT: 'build',
  DOCS_TOOLING: 'fumadocs',
  DOCS_MANIFEST: 'docs/index.md',
};
const checks = [
  'repo: oat docs check --target-dir docs',
  'repo: oat docs nav sync --target-dir docs --check',
];

it('runs only content and navigation checks for plain Markdown without a manifest', () => {
  const result = invoke('verify-docs.ts', {
    ...docs,
    DOCS_TOOLING: 'markdown',
    DOCS_MANIFEST: '',
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.calls).toEqual(checks);
});

it('builds in the docs root and fails on a stale tracked manifest', () => {
  const result = invoke('verify-docs.ts', { ...docs, FAIL: 'git diff' });
  expect(result.status).toBe(1);
  expect(result.calls).toEqual([
    ...checks,
    'docs: pnpm run build',
    'repo: git ls-files --error-unmatch -- docs/index.md',
    'repo: oat docs generate-index --docs-dir docs/pages --output docs/index.md',
    'repo: git diff --exit-code -- docs/index.md',
  ]);
});

it('stops before regenerating an untracked manifest even for Markdown', () => {
  const result = invoke('verify-docs.ts', {
    ...docs,
    DOCS_TOOLING: 'markdown',
    FAIL: 'git ls-files',
  });
  expect(result.status).toBe(1);
  expect(result.calls).toEqual([
    ...checks,
    'repo: git ls-files --error-unmatch -- docs/index.md',
  ]);
});
