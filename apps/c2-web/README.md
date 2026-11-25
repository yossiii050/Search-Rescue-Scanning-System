# @sar/c2-web

C2 web application: React + TypeScript + Vite (ADR-0008). To run the Sprint 1 demo end to end, follow the [demo runbook](../../docs/runbooks/sprint-01-demo.md). Rules: [docs/conventions/c2-web.md](../../docs/conventions/c2-web.md).

This is the app shell (S1-03): header, routing, runtime language switch (Hebrew and English, RTL and LTR), dark theme tokens, and the persistent EXERCISE banner of incident screens (FR-217), plus the live feed abstraction and the incident state (S1-05): a recorded `MockFeed` behind the `LiveIncidentFeed` interface, and a store built from snapshots and sequenced deltas. The base map with 3D terrain (S1-07) lives in `features/map-rendering`, the only module that imports the map engine.

```bash
npm run dev -w @sar/c2-web        # http://localhost:5173
npm test -w @sar/c2-web           # Vitest + Testing Library
npm run lint -w @sar/c2-web       # ESLint, Stylelint, dependency-cruiser, knip, contrast check
npm run build -w @sar/c2-web      # type-check and production build
```

## Structure

```
src/main.tsx              composition root
src/features/app-shell/   layout, routes, language switch, EXERCISE banner (public index: index.ts)
src/features/live-feed/   LiveIncidentFeed, MockFeed (not exported), createFeed
src/features/map-rendering/ MapCanvas: dark style, 3D terrain, interactions (the only map-engine importer)
src/features/incident-state/  store: snapshots, sequenced deltas, gap detection, resync
src/shared/               styles (design tokens), lib (config, clock)
src/test/                 test setup, renderApp / renderWithLocale, rule tests
```

Other features (`map-layers`, `map-rendering`, `panels`, `alerts`, `commands`, `event-log`) are added by their tasks with the same layout.

## Checks (what CI runs)

| Command                      | What it enforces                                                                                                                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lint:ts`                    | ESLint: strict TypeScript, hooks, accessibility, no display text in JSX and in `aria-label`/`title`/`placeholder`/`alt`, no direct HTTP, time, or randomness, named exports, one component per file |
| `lint:css`                   | Stylelint: logical properties only, colors and `z-index` from tokens                                                                                                                                |
| `lint:arch`                  | dependency-cruiser: map libraries only in `map-rendering`, public indexes, allowed imports between features, no cycles                                                                              |
| `lint:unused`                | knip: no unused files, exports, or dependencies                                                                                                                                                     |
| `lint:contrast`              | text/background token pairs are at least 4.5:1 (NFR-904)                                                                                                                                            |
| `typecheck`, `build`, `test` | TypeScript strict, Vite build, unit and component tests (both directions)                                                                                                                           |

`src/test/lint-rules.test.ts`, `stylelint-rules.test.ts`, and `architecture-rules.test.ts` prove that each rule catches the violation it names.

## Configuration

`VITE_` variables are public (see `.env.example`). Never put a secret in one.

The app plays a recorded fixture until the real feed exists (Sprint 2): `VITE_FEED=mock` and `VITE_MOCK_FIXTURE_URL` (default `/fixtures/demo.json`). Put a fixture (the generator of task S1-06 produces one; any file that passes `sar-validate-fixture` works — `MockFeed` rebases fixture times to playback start per ICD-002 §6 so old fixtures show accurate "time since last update") in `apps/c2-web/public/fixtures/`; that folder is git-ignored. Without it the incident screens show that the incident cannot be shown.

The map sources are configuration too (`VITE_MAP_*`, see `.env.example`; decision DD-1, `docs/research/map-sources.md`): hosted OpenFreeMap and Mapterhorn are for Sprint 1 and synthetic exercises only (OQ-012). The dev server needs network access to those hosts. MapLibre is pinned to 5.x on purpose: the deck.gl overlay (9.4) reads `map.transform`, which MapLibre 6 no longer exposes; move to 6 when deck.gl supports it (OQ-013). The frame rate is measured with `scripts/measure-fps.ts` (S1-12, method and results in [docs/performance/c2-rendering.md](../../docs/performance/c2-rendering.md)); on the reference workstation every scenario reaches 60 FPS with 50 participants. Each animation frame rebuilds the participant layers.

`typecheck`, `lint`, `test`, and `build` first build `@sar/contracts` (its generated types and validators are used from `dist`).
