import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// The RTL text plugin is a standalone script the map engine loads in its worker. The package only
// exports its source entry, so the built script next to it is served in the dev server and emitted in
// the build under a fixed name (`import ... ?url` of it is a Promise in the dev server).
const RTL_TEXT_PLUGIN_FILE = 'rtl-text-plugin.js';
function rtlTextPluginAsset(): Plugin {
  const script = readFileSync(
    join(
      dirname(createRequire(import.meta.url).resolve('@mapbox/mapbox-gl-rtl-text')),
      '..',
      'dist',
      'mapbox-gl-rtl-text.js',
    ),
  );
  return {
    name: 'sar-rtl-text-plugin',
    configureServer(server) {
      // Served at the root: if a Vite `base` is ever set, this path and `engine-setup.ts` (BASE_URL) must agree.
      server.middlewares.use(`/${RTL_TEXT_PLUGIN_FILE}`, (_request, response) => {
        response.setHeader('Content-Type', 'text/javascript');
        response.end(script);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: RTL_TEXT_PLUGIN_FILE, source: script });
    },
  };
}

export default defineConfig({
  plugins: [react(), rtlTextPluginAsset()],
  server: { port: 5173 },
  test: {
    environment: 'jsdom',
    // Placeholder configuration for component tests (never real services; the map itself is stubbed).
    env: {
      VITE_FEED: 'mock',
      VITE_MOCK_FIXTURE_URL: '/fixtures/test.json',
      VITE_MAP_VECTOR_TILEJSON: 'https://tiles.test/vector',
      VITE_MAP_TERRAIN_TILEJSON: 'https://tiles.test/terrain.json',
      VITE_MAP_GLYPHS: 'https://tiles.test/fonts/{fontstack}/{range}.pbf',
    },
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: { modules: { classNameStrategy: 'non-scoped' } },
  },
});
