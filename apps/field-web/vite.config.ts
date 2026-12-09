import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

/** App version: `FIELD_APP_VERSION` when set (CI, releases), else `<package version>+<git short sha>`. */
function appVersion(): string {
  const fromEnv = process.env['FIELD_APP_VERSION'];
  if (fromEnv) return fromEnv;
  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    return `${pkg.version}+${sha}`;
  } catch {
    return `${pkg.version}+local`;
  }
}

const APP_VERSION = appVersion();
const SW_VERSION_TOKEN = '__APP_VERSION__';

/** The service worker is a static file in public/: the build writes the app version into the copy in dist/. */
function serviceWorkerVersion(): Plugin {
  let outDir = 'dist';
  return {
    name: 'sar-field-sw-version',
    apply: 'build',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle() {
      const file = join(outDir, 'sw.js');
      writeFileSync(file, readFileSync(file, 'utf8').replaceAll(SW_VERSION_TOKEN, APP_VERSION));
    },
  };
}

// Phones reach the dev server through Tailscale Serve (deploy/compose/README.md): its Host header is the
// tailnet name. `FIELD_ALLOWED_HOSTS` (comma separated) adds more names.
const allowedHosts = [
  '.ts.net',
  ...(process.env['FIELD_ALLOWED_HOSTS'] ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean),
];

export default defineConfig({
  plugins: [react(), serviceWorkerVersion()],
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  server: { port: 5174, strictPort: true, allowedHosts },
  preview: { allowedHosts },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    css: { modules: { classNameStrategy: 'non-scoped' } },
  },
});
