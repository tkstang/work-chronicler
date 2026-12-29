import { fileURLToPath } from 'node:url';

const core = (path: string) =>
  fileURLToPath(new URL(`../src/core/${path}`, import.meta.url));

/** The repository root's `tsconfig.json` paths that `src/core` itself uses */
export const coreAliases = {
  '@core': core(''),
  '@config': core('config'),
  '@storage': core('storage'),
  '@wc-types': core('types'),
  '@workspace': core('workspace'),
};
