// @vitest-environment node
// Proves that the architecture rules of docs/conventions/c2-web.md §2, §5, §7 (A1 to A8) catch what they
// claim: each case builds a small source tree in a temporary folder and runs dependency-cruiser on it.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, test } from 'vitest';

const appRoot = new URL('../..', import.meta.url).pathname;
// The package does not export its bin file: walk up from the app to the hoisted node_modules.
function findBin(from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(
      dir,
      'node_modules',
      'dependency-cruiser',
      'bin',
      'dependency-cruiser.mjs',
    );
    if (existsSync(candidate)) return candidate;
    if (dir === dirname(dir)) throw new Error('dependency-cruiser is not installed');
  }
}
const bin = findBin(appRoot);

function violations(files: Record<string, string>): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'sar-arch-'));
  try {
    copyFileSync(join(appRoot, '.dependency-cruiser.cjs'), join(dir, '.dependency-cruiser.cjs'));
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    const run = spawnSync(
      process.execPath,
      [bin, 'src', '--config', '.dependency-cruiser.cjs', '--output-type', 'json'],
      {
        cwd: dir,
        encoding: 'utf8',
      },
    );
    const report = JSON.parse(run.stdout) as {
      summary: { violations: { rule: { name: string } }[] };
    };
    return [...new Set(report.summary.violations.map((v) => v.rule.name))].sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const idx = (name: string): Record<string, string> => ({
  [`src/features/${name}/index.ts`]: 'export const x = 1;\n',
});
const features = (...names: string[]): Record<string, string> =>
  Object.assign({}, ...names.map(idx));

const cases: { name: string; files: Record<string, string>; expected: string[] }[] = [
  // A1: map libraries
  {
    name: 'A1 map library in panels',
    files: {
      ...features('panels'),
      'src/features/panels/a.ts': "import m from 'maplibre-gl';\nexport const x = m;\n",
    },
    expected: ['map-libs-only-in-map-rendering'],
  },
  {
    name: 'A1 deck.gl package in app-shell',
    files: {
      ...features('app-shell'),
      'src/features/app-shell/a.ts':
        "import { Layer } from '@deck.gl/core';\nexport const x = Layer;\n",
    },
    expected: ['map-libs-only-in-map-rendering'],
  },
  {
    name: 'A1 type-only import of a map library still counts',
    files: {
      ...features('panels'),
      'src/features/panels/a.ts': "import type { Map } from 'maplibre-gl';\nexport type X = Map;\n",
    },
    expected: ['map-libs-only-in-map-rendering'],
  },
  {
    name: 'A1 dynamic import of a map library still counts',
    files: {
      ...features('panels'),
      'src/features/panels/a.ts': "export const x = () => import('react-map-gl');\n",
    },
    expected: ['map-libs-only-in-map-rendering'],
  },
  {
    name: 'A1 allowed in map-rendering',
    files: {
      ...features('map-rendering'),
      'src/features/map-rendering/a.ts': "import m from 'maplibre-gl';\nexport const x = m;\n",
    },
    expected: [],
  },
  {
    name: 'A8 map-rendering index re-exports a map library',
    files: { 'src/features/map-rendering/index.ts': "export { Map } from 'maplibre-gl';\n" },
    expected: ['map-indexes-reexport-no-map-libs'],
  },
  // A7, A6
  {
    name: 'A7 Radix in a feature',
    files: {
      ...features('panels'),
      'src/features/panels/a.ts':
        "import * as D from '@radix-ui/react-dialog';\nexport const x = D;\n",
    },
    expected: ['ui-libs-only-in-shared-ui'],
  },
  {
    name: 'A7 Radix allowed in shared/ui',
    files: {
      'src/shared/ui/a.ts': "import * as D from '@radix-ui/react-dialog';\nexport const x = D;\n",
    },
    expected: [],
  },
  {
    name: 'A7 Motion in a feature',
    files: {
      ...features('panels'),
      'src/features/panels/a.ts':
        "import { motion } from 'motion/react';\nexport const x = motion;\n",
    },
    expected: ['ui-libs-only-in-shared-ui'],
  },
  {
    name: 'A7 Motion allowed in shared/ui',
    files: {
      'src/shared/ui/a.ts': "import { motion } from 'motion/react';\nexport const x = motion;\n",
    },
    expected: [],
  },
  {
    name: 'A7 icon set in a feature',
    files: {
      ...features('panels'),
      'src/features/panels/a.ts':
        "import { IconStar } from '@tabler/icons-react';\nexport const x = IconStar;\n",
    },
    expected: ['ui-libs-only-in-shared-ui'],
  },
  {
    name: 'A7 icon set allowed in shared/ui',
    files: {
      'src/shared/ui/a.ts':
        "import { IconStar } from '@tabler/icons-react';\nexport const x = IconStar;\n",
    },
    expected: [],
  },
  {
    name: 'A6 SignalR in panels',
    files: {
      ...features('panels'),
      'src/features/panels/a.ts':
        "import { HubConnection } from '@microsoft/signalr';\nexport const x = HubConnection;\n",
    },
    expected: ['transport-only-in-live-feed-and-api-client'],
  },
  {
    name: 'A6 SignalR allowed in live-feed',
    files: {
      ...features('live-feed'),
      'src/features/live-feed/a.ts':
        "import { HubConnection } from '@microsoft/signalr';\nexport const x = HubConnection;\n",
    },
    expected: [],
  },
  // A2: public index
  {
    name: 'A2 deep import of another feature (internal MockFeed)',
    files: {
      ...features('live-feed', 'incident-state'),
      'src/features/live-feed/mock-feed.ts': 'export const MockFeed = 1;\n',
      'src/features/incident-state/a.ts':
        "import { MockFeed } from '../live-feed/mock-feed';\nexport const x = MockFeed;\n",
    },
    expected: ['no-deep-feature-imports'],
  },
  {
    name: 'A2 main.tsx deep import',
    files: {
      ...features('app-shell'),
      'src/features/app-shell/a.ts': 'export const x = 1;\n',
      'src/main.tsx': "import { x } from './features/app-shell/a';\nexport const y = x;\n",
    },
    expected: ['no-deep-feature-imports-from-outside'],
  },
  {
    name: 'A2 import through the public index is fine',
    files: {
      ...features('incident-state', 'panels'),
      'src/features/panels/a.ts': "import { x } from '../incident-state';\nexport const y = x;\n",
    },
    expected: [],
  },
  {
    name: 'A2 imports inside one feature are free',
    files: {
      ...features('panels'),
      'src/features/panels/a.ts': "import { b } from './sub/b';\nexport const c = b;\n",
      'src/features/panels/sub/b.ts': 'export const b = 1;\n',
    },
    expected: [],
  },
  // A3: allowed imports
  {
    name: 'A3 panels imports map-rendering',
    files: {
      ...features('panels', 'map-rendering'),
      'src/features/panels/a.ts': "import { x } from '../map-rendering';\nexport const y = x;\n",
    },
    expected: ['feature-imports-panels'],
  },
  {
    name: 'A3 map-rendering imports commands (conventions §2.2)',
    files: {
      ...features('map-rendering', 'commands'),
      'src/features/map-rendering/a.ts': "import { x } from '../commands';\nexport const y = x;\n",
    },
    expected: ['feature-imports-map-rendering'],
  },
  {
    name: 'A3 incident-state imports map-layers',
    files: {
      ...features('incident-state', 'map-layers'),
      'src/features/incident-state/a.ts':
        "import { x } from '../map-layers';\nexport const y = x;\n",
    },
    expected: ['feature-imports-incident-state'],
  },
  {
    name: 'A3 panels imports map-layers and incident-state (allowed)',
    files: {
      ...features('panels', 'map-layers', 'incident-state'),
      'src/features/panels/a.ts':
        "import { x } from '../map-layers';\nimport { x as z } from '../incident-state';\nexport const y = x + z;\n",
    },
    expected: [],
  },
  {
    name: 'A3 app-shell may import every feature',
    files: {
      ...features('app-shell', 'panels', 'map-rendering', 'live-feed'),
      'src/features/app-shell/a.ts':
        "import { x } from '../panels';\nimport { x as m } from '../map-rendering';\nimport { x as l } from '../live-feed';\nexport const y = x + m + l;\n",
    },
    expected: [],
  },
  // A4, A5
  {
    name: 'A4 import cycle',
    files: {
      ...features('panels'),
      'src/features/panels/a.ts': "import { b } from './b';\nexport const a = b;\n",
      'src/features/panels/b.ts': "import { a } from './a';\nexport const b = a;\n",
    },
    expected: ['no-circular'],
  },
  {
    name: 'A5 shared imports a feature',
    files: {
      ...features('panels'),
      'src/shared/lib/a.ts': "import { x } from '../../features/panels';\nexport const y = x;\n",
    },
    expected: ['shared-never-imports-features'],
  },
  {
    name: 'production code imports a test helper',
    files: {
      'src/test/helper.ts': 'export const h = 1;\n',
      'src/shared/lib/a.ts': "import { h } from '../../test/helper';\nexport const y = h;\n",
    },
    expected: ['production-code-never-imports-tests'],
  },
];

describe('architecture rules catch what conventions §11 claims', () => {
  test.each(cases)(
    '$name',
    ({ files, expected }) => {
      expect(violations(files)).toEqual(expected);
    },
    30_000,
  );
});
