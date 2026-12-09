// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { filesWithDevPanel } from './check-dev-panel.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'sar-field-dist-'));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

test('finds developer panel code in a build', () => {
  const dir = build({
    'index.html': '<div id="root"></div>',
    'assets/index.js': 'console.log(1)',
    'assets/dev-panel-abc.js': 'export const m="sar-dev-panel"',
  });
  expect(filesWithDevPanel(dir)).toEqual([join(dir, 'assets', 'dev-panel-abc.js')]);
});

test('passes a build without it', () => {
  expect(filesWithDevPanel(build({ 'assets/index.js': 'console.log(1)' }))).toEqual([]);
});
