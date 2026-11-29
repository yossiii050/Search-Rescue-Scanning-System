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

// Map libraries: only features/map-rendering may import them (conventions §5 rule 1, A1).
const MAP_LIBRARIES = [
  'maplibre-gl',
  'maplibre-gl/*',
  'react-map-gl',
  'react-map-gl/*',
  'deck.gl',
  '@deck.gl/*',
  '@luma.gl/*',
  '@math.gl/*',
  '@vis.gl/*',
  '@loaders.gl/*',
  'pmtiles',
];
// Transport: only features/live-feed and the generated API client (conventions §4 rule 6, A6).
const TRANSPORT_LIBRARIES = ['@microsoft/signalr', '@microsoft/signalr/*'];
// Headless components and animation: only shared/ui (conventions §7 rule 7).
const UI_LIBRARIES = [
  '@radix-ui/*',
  'motion',
  'motion/*',
  'framer-motion',
  '@tabler/icons-react',
  '@tabler/icons-react/*',
];

const restrictedImports = (extra = []) => ({
  'no-restricted-imports': ['error', { patterns: [...extra].map((group) => ({ group: [group] })) }],
});

const DIRECT_TIME = [
  { object: 'Date', property: 'now', message: 'Use the injected clock (shared/lib/clock).' },
  { object: 'Math', property: 'random', message: 'Randomness comes from a seeded source.' },
  { property: 'toLocaleString', message: 'Use the helpers in shared/lib/format.' },
  { property: 'toLocaleDateString', message: 'Use the helpers in shared/lib/format.' },
  { property: 'toLocaleTimeString', message: 'Use the helpers in shared/lib/format.' },
];
// The same APIs reached through window or globalThis are restricted too.
const GLOBAL_APIS = [
  'fetch',
  'WebSocket',
  'XMLHttpRequest',
  'EventSource',
  'setTimeout',
  'setInterval',
];
const NO_HTTP = ['window', 'globalThis'].flatMap((object) =>
  GLOBAL_APIS.map((property) => ({
    object,
    property,
    message:
      'HTTP and sockets live in @sar/api-client and features/live-feed; time in shared/lib/clock.',
  })),
);
const TRANSPORT_APIS = ['fetch', 'WebSocket', 'EventSource'];
const SYNTAX = [
  {
    selector: "MemberExpression[object.name='Intl']",
    message: 'Use the helpers in shared/lib/format (conventions §6 rule 9).',
  },
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message: 'Use the injected clock (shared/lib/clock).',
  },
  {
    selector: "JSXAttribute[name.name='style']",
    message: 'Use CSS Modules and design tokens, not inline styles (conventions §7 rule 3).',
  },
  {
    selector: 'Literal[value=/^https?:\\/\\//]',
    message: 'URLs are configuration (shared/lib/config), not literals (conventions §5 rule 7).',
  },
  {
    selector: 'Literal[value=/^#[0-9a-fA-F]{3,8}$/]',
    message: 'Colors come from design tokens, not literals (conventions §7 rule 1).',
  },
];
const GLOBALS = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'setTimeout',
  'setInterval',
].map((name) => ({
  name,
  message: 'See conventions §3 rule 3 and §4 rule 6: use the clock and the transport layers.',
}));

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'node_modules'] },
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
      // JSX text and the user-visible attributes (conventions A14). Strings outside JSX are review-only.
      'i18next/no-literal-string': [
        'error',
        {
          mode: 'jsx-only',
          'jsx-attributes': { include: ['aria-label', 'title', 'placeholder', 'alt'] },
        },
      ],
      ...restrictedImports([...MAP_LIBRARIES, ...TRANSPORT_LIBRARIES, ...UI_LIBRARIES]),
      'no-restricted-globals': ['error', ...GLOBALS],
      'no-restricted-properties': ['error', ...DIRECT_TIME, ...NO_HTTP],
      'no-restricted-syntax': ['error', ...SYNTAX],
    },
  },
  // Feature public indexes and the single UI index are the only barrels (conventions §2 rule 4).
  {
    files: ['src/features/*/index.ts', 'src/shared/ui/index.ts'],
    rules: { 'barrel-files/avoid-barrel-files': 'off', 'barrel-files/avoid-re-export-all': 'off' },
  },
  // Configuration files may use default exports and Node globals.
  {
    files: ['*.config.{js,ts}', '*.cjs'],
    languageOptions: { globals: { ...globals.node } },
    rules: { 'import-x/no-default-export': 'off', 'no-restricted-syntax': 'off' },
  },
  // The only place with direct time access.
  {
    files: ['src/shared/lib/clock.ts'],
    rules: {
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
    },
  },
  // Map engine isolation: map-rendering may import the map libraries.
  {
    files: ['src/features/map-rendering/**'],
    rules: restrictedImports([...TRANSPORT_LIBRARIES, ...UI_LIBRARIES]),
  },
  // Transport and animation owners.
  {
    files: ['src/features/live-feed/**'],
    rules: {
      ...restrictedImports([...MAP_LIBRARIES, ...UI_LIBRARIES]),
      'no-restricted-globals': [
        'error',
        ...GLOBALS.filter((g) => !['fetch', 'WebSocket', 'EventSource'].includes(g.name)),
      ],
      'no-restricted-properties': [
        'error',
        ...DIRECT_TIME,
        ...NO_HTTP.filter((p) => !TRANSPORT_APIS.includes(p.property)),
      ],
    },
  },
  {
    files: ['src/shared/ui/**'],
    rules: restrictedImports([...MAP_LIBRARIES, ...TRANSPORT_LIBRARIES]),
  },
  // Configuration holders and the format helpers.
  {
    files: ['src/shared/lib/config.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...SYNTAX.filter((s) => !s.selector.includes('https?'))],
    },
  },
  {
    files: ['src/shared/lib/format.ts'],
    rules: {
      'no-restricted-properties': ['error', ...NO_HTTP, DIRECT_TIME[0], DIRECT_TIME[1]],
      'no-restricted-syntax': ['error', ...SYNTAX.filter((s) => !s.selector.includes('Intl'))],
    },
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
      'no-restricted-syntax': [
        'error',
        ...SYNTAX.filter((s) => !s.selector.includes('https?') && !s.selector.includes('#[')),
        {
          selector: 'CallExpression[callee.property.name=/ByTestId$/]',
          message: 'Query by role or accessible name (conventions §9 rule 3).',
        },
      ],
      'no-restricted-globals': ['error', ...GLOBALS],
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
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-restricted-syntax': 'off',
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },
);
