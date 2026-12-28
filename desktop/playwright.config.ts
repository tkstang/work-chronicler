import { defineConfig } from '@playwright/test';

// Drives the packaged app (`pnpm test:e2e` builds it first)
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  workers: 1,
  reporter: 'list',
});
