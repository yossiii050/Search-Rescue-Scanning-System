/* Architecture checks of docs/conventions/c2-web.md §2, §5, §7 (A1 to A8). This file is the source of
   truth for the allowed imports; docs/conventions/c2-web.md §2.1 is the explanatory summary. */

const MAP_LIBRARIES =
  '(maplibre-gl|react-map-gl|deck\\.gl|@deck\\.gl|@luma\\.gl|@math\\.gl|@vis\\.gl|@loaders\\.gl|pmtiles)';
const npm = (names) => `(^|/)node_modules/${names}(/|$)|^${names}(/|$)`;

// Features and the features each may import (besides shared and @sar/contracts), conventions §2.1.
const ALLOWED = {
  auth: [],
  administration: ['auth'],
  'live-feed': [],
  'incident-state': ['live-feed'],
  'map-layers': ['incident-state'],
  'map-rendering': ['map-layers'],
  panels: ['incident-state', 'map-layers', 'commands', 'auth'],
  alerts: ['incident-state', 'commands', 'auth'],
  'event-log': ['incident-state', 'commands', 'auth'],
  incidents: ['incident-state', 'commands', 'auth'],
  teams: ['incident-state', 'commands', 'auth'],
  tasks: ['incident-state', 'commands', 'auth'],
  commands: [],
};

const featureRules = Object.entries(ALLOWED).map(([feature, allowed]) => ({
  name: `feature-imports-${feature}`,
  comment: `${feature} may import only: ${allowed.join(', ') || 'nothing but shared'} (conventions §2.1).`,
  severity: 'error',
  from: { path: `^src/features/${feature}/` },
  to: {
    path: `^src/features/(?!${[feature, ...allowed].map((f) => `${f}/`).join('|')})[^/]+/`,
  },
}));

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'map-libs-only-in-map-rendering',
      comment:
        'Only features/map-rendering imports the map libraries (ADR-0009, conventions §5 rule 1).',
      severity: 'error',
      from: { pathNot: '^src/features/map-rendering/' },
      to: { path: npm(MAP_LIBRARIES) },
    },
    {
      name: 'map-indexes-reexport-no-map-libs',
      comment:
        'The public indexes of map-layers and map-rendering do not re-export map-library code (§5 rule 9).',
      severity: 'error',
      from: { path: '^src/features/map-(rendering|layers)/index\\.ts$' },
      to: { path: npm(MAP_LIBRARIES) },
    },
    {
      name: 'ui-libs-only-in-shared-ui',
      comment: 'Radix, Motion and the icon set are used only inside shared/ui (§7 rules 7 and 8).',
      severity: 'error',
      from: { pathNot: '^src/shared/ui/' },
      to: { path: npm('(@radix-ui|motion|framer-motion|@tabler/icons-react)') },
    },
    {
      name: 'transport-only-in-live-feed-and-api-client',
      comment: 'SignalR is used only inside features/live-feed (§4 rule 6).',
      severity: 'error',
      from: { pathNot: '^src/features/live-feed/' },
      to: { path: npm('@microsoft/signalr') },
    },
    {
      name: 'oidc-only-in-auth-shell-and-live-feed',
      comment:
        'No module outside auth, app-shell, and live-feed imports the OIDC library (S4-13 AC 6).',
      severity: 'error',
      from: { pathNot: '^src/features/(auth|app-shell|live-feed)/' },
      to: { path: npm('oidc-client-ts') },
    },
    {
      name: 'no-deep-feature-imports',
      comment: 'Other modules import a feature through its public index only (§2 rule 3).',
      severity: 'error',
      from: { path: '^src/features/([^/]+)/' },
      to: {
        path: '^src/features/([^/]+)/.+',
        pathNot: ['^src/features/$1/', '^src/features/[^/]+/index\\.ts$'],
      },
    },
    {
      name: 'no-deep-feature-imports-from-outside',
      comment:
        'main.tsx, shared and tests import a feature through its public index only (§2 rule 3).',
      severity: 'error',
      from: { path: '^src/(main\\.tsx|shared/|test/)' },
      to: { path: '^src/features/[^/]+/.+', pathNot: '^src/features/[^/]+/index\\.ts$' },
    },
    {
      name: 'shared-never-imports-features',
      comment: 'shared and ui-state do not know features (§2 rule 6).',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: '^src/features/' },
    },
    {
      name: 'production-code-never-imports-tests',
      comment: 'Test helpers are not part of the application.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/test/', '\\.test\\.[jt]sx?$'] },
      to: { path: '^src/test/' },
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
    ...featureRules,
  ],
  options: {
    // Workspace packages (symlinked from node_modules, resolving to ../../packages) are leaves.
    doNotFollow: { path: 'node_modules|^(\\.\\./)+packages/' },
    tsPreCompilationDeps: true,
    // No tsConfig: the hoisted TypeScript of the repository is 4.9.5 (pulled in by the AsyncAPI CLI) and cannot
    // read this tsconfig. Imports here are relative or package imports, so path mappings are not needed.
    exclude: { path: '\\.(css|json)$' },
    combinedDependencies: true,
  },
};
