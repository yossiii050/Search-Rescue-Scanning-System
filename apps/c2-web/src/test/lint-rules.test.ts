// @vitest-environment node
// Proves that the architecture and convention rules of docs/conventions/c2-web.md §11 catch what they claim:
// each case lints a snippet at a virtual path and expects the rule (or no error).

import { ESLint } from 'eslint';
import { describe, expect, test } from 'vitest';

const eslint = new ESLint({ cwd: new URL('../..', import.meta.url).pathname });

async function rulesFor(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return [
    ...new Set((result?.messages ?? []).map((m) => m.ruleId ?? `fatal: ${m.message}`)),
  ].sort();
}

const cases: { name: string; file: string; code: string; expected: string[] }[] = [
  // A7: the icon set only in shared/ui
  {
    name: 'A7 icon set in a feature',
    file: 'src/features/panels/a.ts',
    code: "import { IconStar } from '@tabler/icons-react';\nexport const x = IconStar;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'A7 icon set allowed in shared/ui',
    file: 'src/shared/ui/a.ts',
    code: "import { IconStar } from '@tabler/icons-react';\nexport const x = IconStar;\n",
    expected: [],
  },
  // A1: map libraries only in map-rendering
  {
    name: 'A1 map library in panels',
    file: 'src/features/panels/a.ts',
    code: "import m from 'maplibre-gl';\nexport const x = m;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'A1 deck.gl subpackage in app-shell',
    file: 'src/features/app-shell/a.ts',
    code: "import { ScatterplotLayer } from '@deck.gl/layers';\nexport const x = ScatterplotLayer;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'A1 pmtiles in shared',
    file: 'src/shared/lib/a.ts',
    code: "import { PMTiles } from 'pmtiles';\nexport const x = PMTiles;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'A1 allowed in map-rendering',
    file: 'src/features/map-rendering/a.ts',
    code: "import m from 'maplibre-gl';\nexport const x = m;\n",
    expected: [],
  },
  // A6: transport
  {
    name: 'A6 fetch in panels',
    file: 'src/features/panels/a.ts',
    code: "export const x = () => fetch('/v1/x');\n",
    expected: ['no-restricted-globals'],
  },
  {
    name: 'A6 window.fetch in panels',
    file: 'src/features/panels/a.ts',
    code: "export const x = () => window.fetch('/v1/x');\n",
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A6 globalThis.fetch',
    file: 'src/features/panels/a.ts',
    code: "export const x = () => globalThis.fetch('/v1/x');\n",
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A6 WebSocket in alerts',
    file: 'src/features/alerts/a.ts',
    code: "export const x = () => new WebSocket('ws://x');\n",
    expected: ['no-restricted-globals'],
  },
  {
    name: 'A6 SignalR in panels',
    file: 'src/features/panels/a.ts',
    code: "import { HubConnection } from '@microsoft/signalr';\nexport const x = HubConnection;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'A6 fetch allowed in live-feed',
    file: 'src/features/live-feed/a.ts',
    code: "export const x = () => fetch('/v1/x');\n",
    expected: [],
  },
  {
    name: 'A6 SignalR allowed in live-feed',
    file: 'src/features/live-feed/a.ts',
    code: "import { HubConnection } from '@microsoft/signalr';\nexport const x = HubConnection;\n",
    expected: [],
  },
  // Radix and Motion only in shared/ui
  {
    name: 'A7 Radix in a feature',
    file: 'src/features/panels/a.ts',
    code: "import * as Dialog from '@radix-ui/react-dialog';\nexport const x = Dialog;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'A7 Motion in a feature',
    file: 'src/features/panels/a.ts',
    code: "import { motion } from 'motion/react';\nexport const x = motion;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'A7 Radix allowed in shared/ui',
    file: 'src/shared/ui/a.ts',
    code: "import * as Dialog from '@radix-ui/react-dialog';\nexport const x = Dialog;\n",
    expected: [],
  },
  // A9/A11/A12/A13/A18
  {
    name: 'A9 any',
    file: 'src/shared/lib/a.ts',
    code: 'export const x = (v: any) => v;\n',
    expected: ['@typescript-eslint/no-explicit-any'],
  },
  {
    name: 'A11 default export',
    file: 'src/shared/lib/a.ts',
    code: 'const a = 1;\nexport default a;\n',
    expected: ['import-x/no-default-export'],
  },
  {
    name: 'A11 file name not kebab-case',
    file: 'src/shared/lib/MyHelper.ts',
    code: 'export const a = 1;\n',
    expected: ['unicorn/filename-case'],
  },
  {
    name: 'A11 two components in a file',
    file: 'src/features/panels/a.tsx',
    code: 'export function A() { return <div />; }\nexport function B() { return <div />; }\n',
    expected: ['react/no-multi-comp'],
  },
  {
    name: 'A11 barrel outside index',
    file: 'src/shared/lib/a.ts',
    code: "export * from './b';\n",
    expected: ['barrel-files/avoid-re-export-all'],
  },
  {
    name: 'A11 barrel allowed in a feature index',
    file: 'src/features/panels/index.ts',
    code: "export { A } from './a';\n",
    expected: [],
  },
  {
    name: 'A12 conditional hook',
    file: 'src/features/panels/a.tsx',
    code: "import { useState } from 'react';\nexport function A({ ok }: { ok: boolean }) { if (ok) { useState(0); } return <div />; }\n",
    expected: ['react-hooks/rules-of-hooks'],
  },
  {
    name: 'A13 image without alt',
    file: 'src/features/panels/a.tsx',
    code: 'export function A() { return <img src="x.png" />; }\n',
    expected: ['jsx-a11y/alt-text'],
  },
  {
    name: 'A18 dangerouslySetInnerHTML',
    file: 'src/features/panels/a.tsx',
    code: 'export function A({ h }: { h: string }) { return <div dangerouslySetInnerHTML={{ __html: h }} />; }\n',
    expected: ['react/no-danger'],
  },
  // A14: display text
  {
    name: 'A14 JSX text',
    file: 'src/features/panels/a.tsx',
    code: 'export function A() { return <p>Hello</p>; }\n',
    expected: ['i18next/no-literal-string'],
  },
  {
    name: 'A14 aria-label',
    file: 'src/features/panels/a.tsx',
    code: 'export function A() { return <button aria-label="Close" />; }\n',
    expected: ['i18next/no-literal-string'],
  },
  {
    name: 'A14 title and placeholder',
    file: 'src/features/panels/a.tsx',
    code: 'export function A() { return <input title="Name" placeholder="Type here" aria-label={"x".length ? undefined : undefined} />; }\n',
    expected: ['i18next/no-literal-string'],
  },
  {
    name: 'A14 technical attributes are fine',
    file: 'src/features/panels/a.tsx',
    code: 'export function A() { return <div className="x" role="note" data-kind="y" />; }\n',
    expected: [],
  },
  // A17/A19/A20/A21 and color literals
  {
    name: 'A17 inline style',
    file: 'src/features/panels/a.tsx',
    code: 'export function A() { return <div style={{ width: 1 }} />; }\n',
    expected: ['no-restricted-syntax'],
  },
  {
    name: 'A19 Date.now',
    file: 'src/features/panels/a.ts',
    code: 'export const x = Date.now();\n',
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A19 new Date()',
    file: 'src/features/panels/a.ts',
    code: 'export const x = new Date();\n',
    expected: ['no-restricted-syntax'],
  },
  {
    name: 'A19 setTimeout',
    file: 'src/features/panels/a.ts',
    code: 'export const x = () => setTimeout(() => 1, 5);\n',
    expected: ['no-restricted-globals'],
  },
  {
    name: 'A19 Math.random',
    file: 'src/features/panels/a.ts',
    code: 'export const x = Math.random();\n',
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A19 allowed in the clock',
    file: 'src/shared/lib/clock.ts',
    code: 'export const x = Date.now();\nexport const y = new Date();\n',
    expected: [],
  },
  {
    name: 'A20 toLocaleString',
    file: 'src/features/panels/a.ts',
    code: 'export const x = (n: number) => n.toLocaleString();\n',
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A20 Intl.NumberFormat',
    file: 'src/features/panels/a.ts',
    code: "export const x = new Intl.NumberFormat('en');\n",
    expected: ['no-restricted-syntax'],
  },
  {
    name: 'A20 Intl allowed in the format helpers',
    file: 'src/shared/lib/format.ts',
    code: "export const x = new Intl.NumberFormat('en');\nexport const y = (n: number) => n.toLocaleString('en');\n",
    expected: [],
  },
  {
    name: 'A6 window.WebSocket',
    file: 'src/features/alerts/a.ts',
    code: "export const x = () => new window.WebSocket('ws://x');\n",
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A6 globalThis.XMLHttpRequest',
    file: 'src/features/alerts/a.ts',
    code: 'export const x = () => new globalThis.XMLHttpRequest();\n',
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A19 window.setTimeout',
    file: 'src/features/panels/a.ts',
    code: 'export const x = () => window.setTimeout(() => 1, 5);\n',
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A19 globalThis.setInterval',
    file: 'src/features/panels/a.ts',
    code: 'export const x = () => globalThis.setInterval(() => 1, 5);\n',
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A6 window.WebSocket allowed in live-feed',
    file: 'src/features/live-feed/a.ts',
    code: "export const x = () => new window.WebSocket('ws://x');\n",
    expected: [],
  },
  {
    name: 'A19 window.setTimeout still restricted in live-feed',
    file: 'src/features/live-feed/a.ts',
    code: 'export const x = () => window.setTimeout(() => 1, 5);\n',
    expected: ['no-restricted-properties'],
  },
  {
    name: 'A19 setTimeout in a test',
    file: 'src/features/panels/a.test.ts',
    code: "import { test } from 'vitest';\ntest('a', () => { setTimeout(() => 1, 5); });\n",
    expected: ['no-restricted-globals'],
  },
  {
    name: 'A21 URL literal',
    file: 'src/features/panels/a.ts',
    code: "export const x = 'https://tiles.example.com/{z}/{x}/{y}.pbf';\n",
    expected: ['no-restricted-syntax'],
  },
  {
    name: 'A16 hex color literal in TS',
    file: 'src/features/panels/a.ts',
    code: "export const x = '#ff0000';\n",
    expected: ['no-restricted-syntax'],
  },
  // A22: tests
  {
    name: 'A22 getByTestId',
    file: 'src/features/panels/a.test.tsx',
    code: "import { screen } from '@testing-library/react';\nimport { test } from 'vitest';\ntest('a', () => { screen.getByTestId('x'); });\n",
    expected: ['no-restricted-syntax'],
  },
  {
    name: 'A22 container queries',
    file: 'src/features/panels/a.test.tsx',
    code: "import { render } from '@testing-library/react';\nimport { test } from 'vitest';\ntest('a', () => { const { container } = render(<div />); container.querySelector('div'); });\n",
    expected: ['testing-library/no-container', 'testing-library/no-node-access'],
  },
];

// Each case runs a real ESLint over the full c2-web config; the first case also loads every plugin and the
// TypeScript project, which takes longer than the 5 s default when the whole suite runs in parallel (S9-01).
// The per-test timeout is raised for this file only; the assertions are unchanged.
const LINT_CASE_TIMEOUT_MS = 60_000;

describe('lint rules catch what conventions §11 claims', () => {
  test.each(cases)(
    '$name',
    async ({ file, code, expected }) => {
      expect(await rulesFor(file, code)).toEqual(expected);
    },
    LINT_CASE_TIMEOUT_MS,
  );
});
