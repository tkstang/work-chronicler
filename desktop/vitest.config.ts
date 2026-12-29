import { defineConfig } from 'vitest/config';

import { coreAliases } from './core-aliases.config.ts';

export default defineConfig({
  test: { include: ['src/**/*.test.ts'] },
  resolve: { alias: coreAliases },
});
