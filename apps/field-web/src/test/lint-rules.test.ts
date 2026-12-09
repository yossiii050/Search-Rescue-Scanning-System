// @vitest-environment node
// Proves that the ESLint rules of docs/conventions/field-web.md catch what they claim (S8-01 AC 2): each case
// lints a snippet at a virtual path and expects the rule (or no error).

import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, test } from 'vitest';

const eslint = new ESLint({ cwd: fileURLToPath(new URL('../..', import.meta.url)) });

async function rulesFor(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return [
    ...new Set((result?.messages ?? []).map((m) => m.ruleId ?? `fatal: ${m.message}`)),
  ].sort();
}

const cases: { name: string; file: string; code: string; expected: string[] }[] = [
  // maplibre-gl only in src/map
  {
    name: 'maplibre-gl in a feature',
    file: 'src/features/field/a.ts',
    code: "import m from 'maplibre-gl';\nexport const x = m;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'maplibre-gl in the core',
    file: 'src/core/a.ts',
    code: "import m from 'maplibre-gl';\nexport const x = m;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'maplibre-gl in src/map',
    file: 'src/map/a.ts',
    code: "import m from 'maplibre-gl';\nexport const x = m;\n",
    expected: [],
  },
  // The core has no React
  {
    name: 'react in the core',
    file: 'src/core/a.ts',
    code: "import { useState } from 'react';\nexport const x = useState;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'the React Zustand binding in the core',
    file: 'src/core/a.ts',
    code: "import { create } from 'zustand';\nexport const x = create;\n",
    expected: ['no-restricted-imports'],
  },
  {
    name: 'vanilla Zustand in the core',
    file: 'src/core/a.ts',
    code: "import { createStore } from 'zustand/vanilla';\nexport const x = createStore;\n",
    expected: [],
  },
  {
    name: 'react in core/react.ts',
    file: 'src/core/react.ts',
    code: "import { useState } from 'react';\nexport const x = useState;\n",
    expected: [],
  },
  // The core uses no DOM-only globals outside its platform adapters
  {
    name: 'localStorage in the core',
    file: 'src/core/store/a.ts',
    code: "export const x = () => localStorage.getItem('k');\n",
    expected: ['no-restricted-globals'],
  },
  {
    name: 'navigator in the core',
    file: 'src/core/a.ts',
    code: 'export const x = () => navigator.onLine;\n',
    expected: ['no-restricted-globals'],
  },
  {
    name: 'indexedDB through globalThis in the core',
    file: 'src/core/a.ts',
    code: "export const x = () => globalThis.indexedDB.open('db');\n",
    expected: ['no-restricted-properties'],
  },
  {
    name: 'document through window in the core',
    file: 'src/core/a.ts',
    code: 'export const x = () => window.document.hidden;\n',
    expected: ['no-restricted-globals', 'no-restricted-properties'],
  },
  {
    name: 'browser globals in a platform adapter',
    file: 'src/core/platform/online.ts',
    code: 'export const x = () => navigator.onLine && !document.hidden;\n',
    expected: [],
  },
  {
    name: 'fetch and timers in the core (also available in Node)',
    file: 'src/core/a.ts',
    code: 'export const x = () => fetch("/v1").then(() => setTimeout(() => undefined, 1));\n',
    expected: [],
  },
  {
    name: 'browser globals in a feature',
    file: 'src/features/field/a.ts',
    code: 'export const x = () => document.hidden;\n',
    expected: [],
  },
  // Colors come from tokens
  {
    name: 'a hex color literal',
    file: 'src/ui/a.ts',
    code: "export const x = '#ff0000';\n",
    expected: ['no-restricted-syntax'],
  },
  // Public indexes are the only barrels
  {
    name: 'a re-export barrel outside a public index',
    file: 'src/ui/barrel.ts',
    code: "export * from './a';\n",
    expected: ['barrel-files/avoid-re-export-all'],
  },
  {
    name: 're-exports in core/index.ts',
    file: 'src/core/index.ts',
    code: "export * from './a';\n",
    expected: [],
  },
  // i18n: no display text in JSX
  {
    name: 'literal text in JSX',
    file: 'src/features/field/a.tsx',
    code: 'export function A() { return <p>Hello</p>; }\n',
    expected: ['i18next/no-literal-string'],
  },
  {
    name: 'a literal aria-label',
    file: 'src/features/field/a.tsx',
    code: 'export function A() { return <button aria-label="Close" />; }\n',
    expected: ['i18next/no-literal-string'],
  },
  {
    name: 'a default export',
    file: 'src/ui/a.ts',
    code: 'export default 1;\n',
    expected: ['import-x/no-default-export'],
  },
];

describe('lint rules catch what docs/conventions/field-web.md claims', () => {
  test.each(cases)(
    '$name',
    async ({ file, code, expected }) => {
      expect(await rulesFor(file, code)).toEqual(expected);
    },
    30_000,
  );
});
