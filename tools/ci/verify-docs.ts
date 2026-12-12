import assert from 'node:assert/strict';

import { run } from './run.ts';

const {
  DOCS_ROOT: root,
  DOCS_CONTENT: content,
  DOCS_TOOLING: tooling,
  DOCS_BUILD_SCRIPT: build,
  DOCS_MANIFEST: manifest,
} = process.env;
assert(root && tooling && manifest !== undefined, 'Missing docs configuration');

run('oat', ['docs', 'check', '--target-dir', root]);
run('oat', ['docs', 'nav', 'sync', '--target-dir', root, '--check']);
if (tooling !== 'markdown') {
  assert(build, 'Missing DOCS_BUILD_SCRIPT');
  run('pnpm', ['run', build], { cwd: root });
}
if (manifest) {
  assert(content, 'Missing DOCS_CONTENT');
  run('git', ['ls-files', '--error-unmatch', '--', manifest]);
  run('oat', [
    'docs',
    'generate-index',
    '--docs-dir',
    content,
    '--output',
    manifest,
  ]);
  run('git', ['diff', '--exit-code', '--', manifest]);
}
console.log('Documentation verified');
