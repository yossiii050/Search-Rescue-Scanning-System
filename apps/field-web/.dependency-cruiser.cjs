/* Architecture checks of docs/conventions/field-web.md (S8-01). This file is the source of truth for the
   allowed imports; the convention document is the explanatory summary.

   Layers: core (device logic, no React) <- features (screens) / ui (primitives) / map / app (routes, providers).
   Everything outside core reaches it through src/core/index.ts (and src/core/react.ts for the hooks). */

const npm = (names) => `(^|/)node_modules/${names}(/|$)|^${names}(/|$)`;
const MAP_LIBRARIES = '(maplibre-gl|react-map-gl|pmtiles|deck\\.gl|@deck\\.gl)';
const REACT_LIBRARIES = '(react|react-dom|react-router|react-i18next|@tabler/icons-react)';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'maplibre-only-in-map',
      comment: 'Only src/map imports the map libraries (ADR-0026 rule 9, same rule as ADR-0009).',
      severity: 'error',
      from: { pathNot: '^src/map/' },
      to: { path: npm(MAP_LIBRARIES) },
    },
    {
      name: 'core-only-through-public-api',
      comment:
        'Features, ui, map, app and main import core through src/core/index.ts or src/core/react.ts only.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/core/' },
      to: { path: '^src/core/', pathNot: '^src/core/(index|react)\\.ts$' },
    },
    {
      name: 'core-has-no-react',
      comment:
        'The core is plain TypeScript (ADR-0026 rule 12); only src/core/react.ts (the hooks) imports React.',
      severity: 'error',
      from: { path: '^src/core/', pathNot: '^src/core/react\\.ts$' },
      to: { path: npm(REACT_LIBRARIES) },
    },
    {
      name: 'core-is-a-leaf',
      comment: 'The core does not know screens, primitives, the map, or the app shell.',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: '^src/(features|ui|map|app|main\\.tsx)' },
    },
    {
      name: 'ui-is-a-leaf',
      comment:
        'ui (primitives, tokens, icons) does not import features, the map, or the app shell.',
      severity: 'error',
      from: { path: '^src/ui/' },
      to: { path: '^src/(features|map|app|main\\.tsx)' },
    },
    {
      name: 'map-does-not-import-screens',
      comment: 'map renders data it is given; it does not import features or the app shell.',
      severity: 'error',
      from: { path: '^src/map/' },
      to: { path: '^src/(features|app|main\\.tsx)' },
    },
    {
      name: 'features-do-not-import-app',
      comment: 'The app shell wires features, never the other way round.',
      severity: 'error',
      from: { path: '^src/features/' },
      to: { path: '^src/(app|main\\.tsx)' },
    },
    {
      name: 'no-deep-feature-imports',
      comment: 'Other modules import a feature through its public index only.',
      severity: 'error',
      from: { path: '^src/features/([^/]+)/' },
      to: {
        path: '^src/features/([^/]+)/.+',
        pathNot: ['^src/features/$1/', '^src/features/[^/]+/index\\.ts$'],
      },
    },
    {
      name: 'no-deep-feature-imports-from-outside',
      comment: 'The app shell, main.tsx and tests import a feature through its public index only.',
      severity: 'error',
      from: { path: '^src/(main\\.tsx|app/|ui/|map/|test/)' },
      to: { path: '^src/features/[^/]+/.+', pathNot: '^src/features/[^/]+/index\\.ts$' },
    },
    {
      name: 'production-code-never-imports-tests',
      comment: 'Test helpers are not part of the application.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/test/', '\\.test\\.[jt]sx?$'] },
      to: { path: '^src/test/' },
    },
    {
      name: 'location-providers-only-in-composition-roots',
      comment:
        'ADR-0011 §3, ADR-0026 rule 3: code depends on the LocationProvider interface; only the composition roots (default-core, loopback-core) and tests pick an implementation (type-only imports pick none).',
      severity: 'error',
      from: {
        path: '^src/',
        pathNot: [
          '^src/core/location/',
          '^src/core/(default|loopback)-core\\.ts$',
          '\\.test\\.[jt]sx?$',
        ],
      },
      to: {
        path: '^src/core/location/(browser-geolocation|replay-location)-provider\\.ts$',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'oidc-client-only-in-its-adapter',
      comment:
        'S8-06: oidc-client-ts (tokens, redirects, localStorage) stays behind the OidcSessionClient adapter src/core/platform/oidc-client.ts; only the default core picks Keycloak.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/core/platform/oidc-client\\.ts$'] },
      to: { path: 'oidc-client-ts' },
    },
    {
      name: 'oidc-adapter-only-in-default-core',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/core/default-core\\.ts$', '\\.test\\.[jt]sx?$'] },
      to: { path: '^src/core/platform/oidc-client\\.ts$' },
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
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
