import js from '@eslint/js';
import barrelFiles from 'eslint-plugin-barrel-files';
import i18next from 'eslint-plugin-i18next';
import importX from 'eslint-plugin-import-x';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import testingLibrary from 'eslint-plugin-testing-library';
import unicorn from 'eslint-plugin-unicorn';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Rules of docs/conventions/field-web.md. The import-graph rules (core public API, layers) live in
// .dependency-cruiser.cjs; the rules below are the ones a linter sees better than a graph.

// Map libraries: only src/map may import them (ADR-0026 rule 9).
const MAP_LIBRARIES = [
  'maplibre-gl',
  'maplibre-gl/*',
  'react-map-gl',
  'react-map-gl/*',
  'deck.gl',
  '@deck.gl/*',
  'pmtiles',
];
// The core is plain TypeScript (ADR-0026 rule 12): no React in it (except core/react.ts), vanilla Zustand only.
const REACT_LIBRARIES = [
  'react',
  'react/*',
  'react-dom',
  'react-dom/*',
  'react-router',
  'react-i18next',
  'i18next',
  '@tabler/icons-react',
  'zustand/react',
  { regex: '^zustand$' },
];

const restrictedImports = (groups, message) => ({
  'no-restricted-imports': [
    'error',
    {
      patterns: groups.map((group) => ({
        ...(typeof group === 'string' ? { group: [group] } : group),
        ...(message ? { message } : {}),
      })),
    },
  ],
});

// Browser-only globals: the core runs in Node too (tests, later a shared package). Anything that needs the
// DOM, storage, or the page lives in src/core/platform/** behind an adapter interface.
const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'screen',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'IDBKeyRange',
  'caches',
  'Notification',
  'AudioContext',
  'Audio',
  'HTMLElement',
  'MutationObserver',
  'ResizeObserver',
  'IntersectionObserver',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'matchMedia',
  'getComputedStyle',
].map((name) => ({
  name,
  message:
    'src/core runs without a DOM: use a platform adapter in src/core/platform (docs/conventions/field-web.md).',
}));
const DOM_PROPERTIES = ['window', 'globalThis', 'self'].flatMap((object) =>
  DOM_GLOBALS.map(({ name, message }) => ({ object, property: name, message })),
);

const SYNTAX = [
  {
    selector: 'Literal[value=/^#[0-9a-fA-F]{3,8}$/]',
    message: 'Colors come from design tokens, not literals.',
  },
];

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'node_modules', 'public'] },
  { settings: { react: { version: 'detect' } } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  react.configs.flat.recommended,
  react.configs.flat['jsx-runtime'],
  reactHooks.configs.flat.recommended,
  jsxA11y.flatConfigs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser }, ecmaVersion: 2023, sourceType: 'module' },
    plugins: { 'import-x': importX, unicorn, 'barrel-files': barrelFiles, i18next },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'import-x/no-default-export': 'error',
      'unicorn/filename-case': ['error', { case: 'kebabCase' }],
      'react/no-multi-comp': ['error', { ignoreStateless: false }],
      'react/no-danger': 'error',
      'react/prop-types': 'off',
      'barrel-files/avoid-barrel-files': 'error',
      'barrel-files/avoid-re-export-all': 'error',
      // JSX text and the user-visible attributes. Strings outside JSX are review-only.
      'i18next/no-literal-string': [
        'error',
        {
          mode: 'jsx-only',
          'jsx-attributes': { include: ['aria-label', 'title', 'placeholder', 'alt'] },
        },
      ],
      ...restrictedImports(
        MAP_LIBRARIES,
        'Only src/map imports the map libraries (ADR-0026 rule 9).',
      ),
      'no-restricted-syntax': ['error', ...SYNTAX],
    },
  },
  // The public indexes are the only barrels.
  {
    files: [
      'src/core/index.ts',
      'src/core/react.ts',
      'src/features/*/index.ts',
      'src/ui/index.ts',
      'src/map/index.ts',
    ],
    rules: { 'barrel-files/avoid-barrel-files': 'off', 'barrel-files/avoid-re-export-all': 'off' },
  },
  // The map module is the only importer of the map libraries.
  {
    files: ['src/map/**'],
    rules: restrictedImports([]),
  },
  // The core: no React, no DOM-only globals (the platform adapters are the exception, below).
  {
    files: ['src/core/**'],
    ignores: ['src/core/react.ts'],
    rules: {
      ...restrictedImports(
        [...MAP_LIBRARIES, ...REACT_LIBRARIES],
        'src/core is plain TypeScript: no React and no map libraries (use zustand/vanilla).',
      ),
      'no-restricted-globals': ['error', ...DOM_GLOBALS],
      'no-restricted-properties': ['error', ...DOM_PROPERTIES],
      'i18next/no-literal-string': 'off',
    },
  },
  {
    files: ['src/core/react.ts'],
    rules: restrictedImports(
      MAP_LIBRARIES,
      'Only src/map imports the map libraries (ADR-0026 rule 9).',
    ),
  },
  {
    files: ['src/core/platform/**'],
    rules: {
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },
  // The developer panel (dev builds only, never in production) is an English-only tool, not a screen.
  {
    files: ['src/app/dev/**'],
    rules: { 'i18next/no-literal-string': 'off' },
  },
  // Configuration files may use default exports and Node globals.
  {
    files: ['*.config.{js,ts}', '*.cjs'],
    languageOptions: { globals: { ...globals.node } },
    rules: { 'import-x/no-default-export': 'off', 'no-restricted-syntax': 'off' },
  },
  // Tests: Testing Library rules, and the data they need.
  {
    files: ['**/*.test.{ts,tsx}', 'src/test/**'],
    ...testingLibrary.configs['flat/react'],
  },
  {
    files: ['**/*.test.{ts,tsx}', 'src/test/**'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      'i18next/no-literal-string': 'off',
      'react/no-multi-comp': 'off',
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
      'no-restricted-syntax': [
        'error',
        ...SYNTAX.filter((s) => !s.selector.includes('#[')),
        {
          selector: 'CallExpression[callee.property.name=/ByTestId$/]',
          message: 'Query by role or accessible name.',
        },
      ],
    },
  },
  // Vitest has no automatic cleanup without globals: the setup file does it.
  {
    files: ['src/test/setup.ts'],
    rules: { 'testing-library/no-manual-cleanup': 'off' },
  },
  // Scripts run in Node.
  {
    files: ['scripts/**'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: { 'no-restricted-syntax': 'off', 'unicorn/filename-case': 'off' },
  },
);
