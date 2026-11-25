import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The RTL text plugin is a standalone script the map engine loads in its worker. The package only
// exports its source entry, so the built script next to it is aliased to a name `map-rendering` imports.
const rtlTextPlugin = join(
  dirname(createRequire(import.meta.url).resolve('@mapbox/mapbox-gl-rtl-text')),
  '..',
  'dist',
  'mapbox-gl-rtl-text.js',
);

export default defineConfig({
  plugins: [react()],
  resolve: { alias: [{ find: /^rtl-text-plugin\?url$/, replacement: `${rtlTextPlugin}?url` }] },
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
