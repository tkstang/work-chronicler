import { fileURLToPath } from 'node:url';

import stylex from '@stylexjs/unplugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

import { coreAliases } from './core-aliases.config.ts';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * The built window loads its own files and nothing else. The dev server
 * needs inline scripts and a socket, so there it gets StyleX's dev styles
 * instead.
 */
const page = (): Plugin => {
  let dev = false;
  return {
    name: 'page',
    configResolved(config) {
      dev = config.command === 'serve';
    },
    transformIndexHtml: () =>
      dev
        ? [
            {
              tag: 'link',
              attrs: { rel: 'stylesheet', href: '/virtual:stylex.css' },
            },
            {
              tag: 'script',
              attrs: { type: 'module', src: '/@id/virtual:stylex:runtime' },
            },
          ]
        : [
            {
              tag: 'meta',
              attrs: {
                'http-equiv': 'Content-Security-Policy',
                content:
                  "default-src 'none'; script-src 'self'; style-src 'self'",
              },
              injectTo: 'head-prepend',
            },
          ],
  };
};

export default defineConfig({
  main: {
    // Everything is bundled, the repository's own `src/core` included, so
    // the app reads a log with the command line's code
    build: {
      externalizeDeps: false,
      rollupOptions: { input: { index: at('src/main/index.ts') } },
    },
    resolve: { alias: coreAliases },
  },
  preload: {
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: { index: at('src/preload/index.ts') },
        // A sandboxed window only runs a CommonJS preload
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: at('src/renderer'),
    build: { rollupOptions: { input: at('src/renderer/index.html') } },
    plugins: [stylex({ useCSSLayers: true }), react(), page()],
  },
});
