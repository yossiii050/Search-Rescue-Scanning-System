import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const SRC = resolve(process.cwd(), 'src');
const MAP_LIBRARIES =
  /['"](maplibre-gl|react-map-gl|deck\.gl|@deck\.gl\/|@luma\.gl\/|@math\.gl\/|@vis\.gl\/|@loaders\.gl\/|pmtiles)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe('only map-rendering knows the map engine (S1-07 AC 3, ADR-0009)', () => {
  test('no source file outside features/map-rendering imports a map library', () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => !relative(SRC, file).startsWith(join('features', 'map-rendering')))
      .filter((file) => !/\.test\.tsx?$/.test(file))
      .filter((file) => MAP_LIBRARIES.test(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => relative(SRC, file))).toEqual([]);
  });

  test('the public index exports no engine object, only the component and plain types', async () => {
    const index = readFileSync(join(SRC, 'features', 'map-rendering', 'index.ts'), 'utf8');
    expect(index).not.toMatch(MAP_LIBRARIES);
    expect(index).toMatch(/MapCanvas/);
  });
});
