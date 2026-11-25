import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { baseFixture } from '../../test/fixture-builders';
import { createManualClock } from '../../test/manual-clock';
import * as liveFeed from './index';

const SRC = resolve(process.cwd(), 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe('no module outside live-feed knows whether the feed is mock or real (S1-05 AC 3)', () => {
  test('the public index exports only the factory: MockFeed and HubFeed are not reachable', () => {
    expect(Object.keys(liveFeed).sort()).toEqual(['createFeed']);
  });

  test('the created feed answers through the LiveIncidentFeed interface', async () => {
    const feed = liveFeed.createFeed({
      kind: 'mock',
      fixture: baseFixture(),
      clock: createManualClock(),
    });
    expect((await feed.describe()).streams).toEqual(['telemetry', 'operations']);
    expect((await feed.loadSnapshot('telemetry')).stream).toBe('telemetry');
    expect(typeof feed.subscribe(() => undefined)).toBe('function');
  });

  test('no source file outside features/live-feed mentions a feed implementation', () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => !relative(SRC, file).startsWith(join('features', 'live-feed')))
      .filter(
        (file) =>
          !relative(SRC, file).endsWith('.test.ts') && !relative(SRC, file).endsWith('.test.tsx'),
      )
      .filter((file) => /MockFeed|HubFeed|mock-feed|hub-feed/.test(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => relative(SRC, file))).toEqual([]);
  });
});
