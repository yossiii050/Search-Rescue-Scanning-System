// @vitest-environment node
// Proves that the architecture rules of docs/conventions/field-web.md catch what they claim (S8-01 AC 2): each
// case builds a small source tree in a temporary folder and runs dependency-cruiser on it with the real config.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const appRoot = fileURLToPath(new URL('../..', import.meta.url));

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
  const dir = mkdtempSync(join(tmpdir(), 'sar-field-arch-'));
  try {
    copyFileSync(join(appRoot, '.dependency-cruiser.cjs'), join(dir, '.dependency-cruiser.cjs'));
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    const run = spawnSync(
      process.execPath,
      [bin, 'src', '--config', '.dependency-cruiser.cjs', '--output-type', 'json'],
      { cwd: dir, encoding: 'utf8' },
    );
    const report = JSON.parse(run.stdout) as {
      summary: { violations: { rule: { name: string } }[] };
    };
    return [...new Set(report.summary.violations.map((v) => v.rule.name))].sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const core = {
  'src/core/index.ts': "export { secret } from './store/secret';\nexport const x = 1;\n",
  'src/core/store/secret.ts': 'export const secret = 1;\n',
};
const feature = (name: string): Record<string, string> => ({
  [`src/features/${name}/index.ts`]: 'export const x = 1;\n',
});

const cases: { name: string; files: Record<string, string>; expected: string[] }[] = [
  // Rule 1: only src/map imports maplibre-gl
  {
    name: 'maplibre-gl in a feature',
    files: {
      ...feature('field'),
      'src/features/field/a.ts': "import m from 'maplibre-gl';\nexport const x = m;\n",
    },
    expected: ['maplibre-only-in-map'],
  },
  {
    name: 'maplibre-gl type import in a feature still counts',
    files: {
      ...feature('field'),
      'src/features/field/a.ts': "import type { Map } from 'maplibre-gl';\nexport type X = Map;\n",
    },
    expected: ['maplibre-only-in-map'],
  },
  {
    name: 'maplibre-gl dynamic import in the app shell still counts',
    files: { 'src/app/a.ts': "export const x = () => import('maplibre-gl');\n" },
    expected: ['maplibre-only-in-map'],
  },
  {
    name: 'maplibre-gl in the core',
    files: { 'src/core/index.ts': "import m from 'maplibre-gl';\nexport const x = m;\n" },
    expected: ['maplibre-only-in-map'],
  },
  {
    name: 'maplibre-gl in ui',
    files: { 'src/ui/a.ts': "import m from 'maplibre-gl';\nexport const x = m;\n" },
    expected: ['maplibre-only-in-map'],
  },
  {
    name: 'maplibre-gl allowed in src/map',
    files: { 'src/map/field-map.ts': "import m from 'maplibre-gl';\nexport const x = m;\n" },
    expected: [],
  },
  // Rule 2: core only through its public API
  {
    name: 'a feature imports a core internal',
    files: {
      ...core,
      'src/features/field/index.ts':
        "import { secret } from '../../core/store/secret';\nexport const x = secret;\n",
    },
    expected: ['core-only-through-public-api'],
  },
  {
    name: 'the app shell imports a core internal',
    files: {
      ...core,
      'src/app/a.ts': "import { secret } from '../core/store/secret';\nexport const x = secret;\n",
    },
    expected: ['core-only-through-public-api'],
  },
  {
    name: 'main.tsx imports a core internal',
    files: {
      ...core,
      'src/main.tsx': "import { secret } from './core/store/secret';\nexport const x = secret;\n",
    },
    expected: ['core-only-through-public-api'],
  },
  {
    name: 'a feature imports core/index.ts',
    files: {
      ...core,
      'src/features/field/index.ts': "import { x } from '../../core';\nexport const y = x;\n",
    },
    expected: [],
  },
  {
    name: 'a feature imports core/react.ts',
    files: {
      ...core,
      'src/core/react.ts': "import { useState } from 'react';\nexport const useX = useState;\n",
      'src/features/field/index.ts':
        "import { useX } from '../../core/react';\nexport const y = useX;\n",
    },
    expected: [],
  },
  {
    name: 'imports inside the core are free',
    files: {
      ...core,
      'src/core/other.ts': "import { secret } from './store/secret';\nexport const y = secret;\n",
    },
    expected: [],
  },
  // Rule 3: the core has no React
  {
    name: 'react in the core',
    files: {
      'src/core/store/a.ts': "import { useState } from 'react';\nexport const x = useState;\n",
    },
    expected: ['core-has-no-react'],
  },
  {
    name: 'react-router in the core',
    files: {
      'src/core/a.ts':
        "import { useNavigate } from 'react-router';\nexport const x = useNavigate;\n",
    },
    expected: ['core-has-no-react'],
  },
  {
    name: 'react-dom in the core',
    files: {
      'src/core/a.ts':
        "import { createRoot } from 'react-dom/client';\nexport const x = createRoot;\n",
    },
    expected: ['core-has-no-react'],
  },
  {
    name: 'react allowed in core/react.ts',
    files: {
      'src/core/react.ts': "import { useState } from 'react';\nexport const x = useState;\n",
    },
    expected: [],
  },
  // Layers
  {
    name: 'the core imports a feature',
    files: {
      ...feature('field'),
      'src/core/a.ts': "import { x } from '../features/field';\nexport const y = x;\n",
    },
    expected: ['core-is-a-leaf'],
  },
  {
    name: 'ui imports a feature',
    files: {
      ...feature('field'),
      'src/ui/a.ts': "import { x } from '../features/field';\nexport const y = x;\n",
    },
    expected: ['ui-is-a-leaf'],
  },
  {
    name: 'map imports the app shell',
    files: {
      'src/app/a.ts': 'export const x = 1;\n',
      'src/map/a.ts': "import { x } from '../app/a';\nexport const y = x;\n",
    },
    expected: ['map-does-not-import-screens'],
  },
  {
    name: 'a feature imports the app shell',
    files: {
      'src/app/a.ts': 'export const x = 1;\n',
      'src/features/field/index.ts': "import { x } from '../../app/a';\nexport const y = x;\n",
    },
    expected: ['features-do-not-import-app'],
  },
  {
    name: 'deep import of another feature',
    files: {
      ...feature('field'),
      'src/features/field/internal.ts': 'export const secret = 1;\n',
      'src/features/waiting/index.ts':
        "import { secret } from '../field/internal';\nexport const x = secret;\n",
    },
    expected: ['no-deep-feature-imports'],
  },
  {
    name: 'the app shell deep-imports a feature',
    files: {
      ...feature('field'),
      'src/features/field/internal.ts': 'export const secret = 1;\n',
      'src/app/a.ts':
        "import { secret } from '../features/field/internal';\nexport const x = secret;\n",
    },
    expected: ['no-deep-feature-imports-from-outside'],
  },
  {
    name: 'the app shell imports a feature through its index',
    files: {
      ...feature('field'),
      'src/app/a.ts': "import { x } from '../features/field';\nexport const y = x;\n",
    },
    expected: [],
  },
  {
    name: 'import cycle',
    files: {
      'src/ui/a.ts': "import { b } from './b';\nexport const a = b;\n",
      'src/ui/b.ts': "import { a } from './a';\nexport const b = a;\n",
    },
    expected: ['no-circular'],
  },
  {
    name: 'production code imports a test helper',
    files: {
      'src/test/helper.ts': 'export const h = 1;\n',
      'src/ui/a.ts': "import { h } from '../test/helper';\nexport const y = h;\n",
    },
    expected: ['production-code-never-imports-tests'],
  },
  // ADR-0011 §3: only the composition roots pick a location provider
  {
    name: 'the core factory imports the browser location provider',
    files: {
      'src/core/location/browser-geolocation-provider.ts': 'export class P {}\n',
      'src/core/create-core.ts':
        "import { P } from './location/browser-geolocation-provider';\nexport const x = new P();\n",
    },
    expected: ['location-providers-only-in-composition-roots'],
  },
  {
    name: 'a feature imports the replay location provider',
    files: {
      'src/core/location/replay-location-provider.ts': 'export class R {}\n',
      'src/features/field/index.ts':
        "import { R } from '../../core/location/replay-location-provider';\nexport const x = new R();\n",
    },
    expected: ['core-only-through-public-api', 'location-providers-only-in-composition-roots'],
  },
  {
    name: 'the composition roots pick providers; a type-only import picks none',
    files: {
      'src/core/location/browser-geolocation-provider.ts': 'export class P {}\n',
      'src/core/location/replay-location-provider.ts': 'export class R {}\nexport type T = 1;\n',
      'src/core/default-core.ts':
        "import { P } from './location/browser-geolocation-provider';\nexport const x = new P();\n",
      'src/core/loopback-core.ts':
        "import { R } from './location/replay-location-provider';\nexport const y = new R();\n",
      'src/core/fixture/demo.ts':
        "import type { T } from '../location/replay-location-provider';\nexport const z: T = 1;\n",
    },
    expected: [],
  },
  // S8-06: oidc-client-ts stays behind its adapter, which only the default core picks
  {
    name: 'the session provider imports oidc-client-ts directly',
    files: {
      'src/core/session/oidc-session-provider.ts':
        "import { UserManager } from 'oidc-client-ts';\nexport const m = UserManager;\n",
    },
    expected: ['oidc-client-only-in-its-adapter'],
  },
  {
    name: 'the core factory picks the OIDC adapter',
    files: {
      'src/core/platform/oidc-client.ts':
        "import { UserManager } from 'oidc-client-ts';\nexport const m = UserManager;\n",
      'src/core/create-core.ts':
        "import { m } from './platform/oidc-client';\nexport const x = m;\n",
    },
    expected: ['oidc-adapter-only-in-default-core'],
  },
  {
    name: 'the default core picks the OIDC adapter',
    files: {
      'src/core/platform/oidc-client.ts':
        "import { UserManager } from 'oidc-client-ts';\nexport const m = UserManager;\n",
      'src/core/default-core.ts':
        "import { m } from './platform/oidc-client';\nexport const x = m;\n",
    },
    expected: [],
  },
];

describe('architecture rules catch what docs/conventions/field-web.md claims', () => {
  test.each(cases)(
    '$name',
    ({ files, expected }) => {
      expect(violations(files)).toEqual(expected);
    },
    30_000,
  );
});
