// @vitest-environment node
// The installability files (S8-01 AC 3, the static half; `npm run test:pwa` checks the served half in WebKit).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

interface Manifest {
  name: string;
  short_name: string;
  display: string;
  orientation: string;
  start_url: string;
  scope: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
}
const manifest = JSON.parse(read('public/manifest.webmanifest')) as Manifest;

describe('manifest.webmanifest', () => {
  test('is a standalone, portrait app with a dark theme', () => {
    expect(manifest.display).toBe('standalone');
    expect(manifest.orientation).toBe('portrait');
    expect(manifest.name).not.toBe('');
    expect(manifest.short_name).not.toBe('');
    expect(manifest.theme_color).toBe('#0b1117');
    expect(manifest.background_color).toBe('#0b1117');
  });

  test('lists 192 and 512 PNG icons and the Apple touch icon, all present', () => {
    const sizes = manifest.icons.map((icon) => icon.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect(sizes).toContain('180x180');
    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png');
      expect(existsSync(join(root, 'public', icon.src)), icon.src).toBe(true);
    }
  });

  test('the theme color of the manifest and of index.html agree', () => {
    expect(read('index.html')).toContain(
      `<meta name="theme-color" content="${manifest.theme_color}" />`,
    );
  });
});

describe('index.html', () => {
  const html = read('index.html');
  test('has the iPhone installation meta tags and the manifest link', () => {
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="apple-mobile-web-app-status-bar-style"');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
  });

  test('sets lang and dir on the root', () => {
    expect(html).toMatch(/<html lang="he" dir="rtl">/);
  });
});

describe('sw.js', () => {
  const sw = read('public/sw.js');
  test('carries the version token that the build replaces', () => {
    expect(sw).toContain("const APP_VERSION = '__APP_VERSION__'");
  });

  test('names caches by version and deletes the old ones on activate', () => {
    expect(sw).toContain('`${CACHE_PREFIX}${APP_VERSION}`');
    expect(sw).toContain('key !== CACHE');
    expect(sw).toContain('caches.delete(key)');
    expect(sw).toContain('self.clients.claim()');
    expect(sw).toContain('self.skipWaiting()');
  });

  test('serves the network first and answers GET_VERSION', () => {
    expect(sw).toMatch(/await fetch\(request\)[\s\S]*caches\.match\(request\)/);
    expect(sw).toContain("'GET_VERSION'");
    expect(sw).toContain("type: 'VERSION'");
  });

  test('never caches server calls', () => {
    expect(sw).toContain("['/v1/', '/auth/', '/hubs/']");
  });
});
