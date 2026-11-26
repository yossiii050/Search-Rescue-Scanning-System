# @sar/c2-web

C2 web application: React + TypeScript + Vite (ADR-0008). The Sprint 3 coverage demo is in the [Sprint 3 runbook](../../docs/runbooks/sprint-03-demo.md). To run the Sprint 1 (recorded feed) and Sprint 2 (live feed) demos end to end, follow the [demo runbook](../../docs/runbooks/sprint-02-demo.md). Rules: [docs/conventions/c2-web.md](../../docs/conventions/c2-web.md).

This app implements the C2 situational picture (architecture §7.1):

- **`app-shell`** (S1-03, S2-19): layout, routing, runtime language switch (Hebrew and English, RTL and LTR), dark theme tokens, persistent **EXERCISE** banner on incident screens (FR-217), and the header connection/stream-health indicator (`StreamHealthIndicator`, ICD-002 §1.1 rule 6).
- **`live-feed`** (S1-05, S2-18, S2-19): `LiveIncidentFeed` interface and `createFeed` factory with two internal implementations: `MockFeed` (deterministic playback of a `MockFixture` with automatic time rebasing to playback start, ICD-002 §6) and `HubFeed` (SignalR `/hubs/c2` + OpenAPI snapshots through `@sar/api-client`, server-clock offset per ICD-002 §2.1, `fromSeq` merged position handling, and exponential-backoff recovery per ICD-002 §1.1).
- **`incident-state`** (S1-05): Zustand store built from snapshots and sequenced deltas per stream, with gap detection and resync.
- **`map-layers` & `map-rendering`** (S1-07, S1-08, S1-09, S1-11): engine-neutral layer descriptors (`map-layers`) and the isolated MapLibre + deck.gl renderer (`map-rendering`, the only module that imports map libraries, ADR-0009), with 3D terrain, smooth 500 ms marker interpolation without extrapolation (FR-703 AC 2), and camera focus actions (FR-711).
- **`panels`** (S1-10): participant list, slide-in participant details panel, and layer legend with live-ticking server-clock relative times.

```bash
npm run dev -w @sar/c2-web        # http://localhost:5173
npm test -w @sar/c2-web           # Vitest + Testing Library
npm run lint -w @sar/c2-web       # ESLint, Stylelint, dependency-cruiser, knip, contrast check
npm run build -w @sar/c2-web      # type-check and production build
```

## Structure

```
src/main.tsx                   composition root (creates MockFeed or HubFeed from config, mounts app-shell)
src/features/app-shell/        layout, routes, language switch, EXERCISE banner, stream-health indicator, MapView
src/features/live-feed/        LiveIncidentFeed, MockFeed & HubFeed (not exported), createFeed, server-clock, backoff
src/features/incident-state/   store: snapshots, sequenced deltas, gap detection, resync
src/features/map-layers/       engine-neutral layer descriptors and legend model
src/features/map-rendering/    MapCanvas & DeckLayers: dark style, 3D terrain, participant animation (only map-engine importer)
src/features/panels/           participant list, participant details panel, layer legend, search-area focus
src/shared/                    ui primitives, styles (design tokens), ui-state (selection, camera, layer visibility), lib (config, clock, format)
src/test/                      test setup, renderApp / renderWithLocale, lint/stylelint/architecture rule tests
scripts/                       check-contrast.ts, measure-fps.ts (S1-12), measure-latency.ts (S2-21)
```

Other features (`alerts`, `commands`, `event-log`) are added by their tasks with the same layout.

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

- **Recorded feed (`VITE_FEED=mock`, Sprint 1 demo):** plays `VITE_MOCK_FIXTURE_URL` (default `/fixtures/demo.json`). Generate a fixture into `apps/c2-web/public/fixtures/demo.json` (git-ignored) with `npx sar-fixture-gen --out apps/c2-web/public/fixtures/demo.json` (S1-06). `MockFeed` automatically rebases all fixture timestamps to playback start (S2-18, ICD-002 §6), so `--start-time` is not required for "time since last update" to be current.
- **Live feed (`VITE_FEED=live`, Sprint 2 demo):** connects `HubFeed` to `VITE_API_BASE_URL` (default `http://localhost:5000`, the edge gateway) and `VITE_HUB_URL` (`http://localhost:5000/hubs/c2`), using `VITE_DEV_ACCESS_TOKEN` (`dev:controller`, development-only authentication per D5). In the Docker Compose `full` profile (`deploy/compose/compose.yaml`), `c2-web` is built with `VITE_FEED=live` and served at `http://localhost:5173`.

The map sources are configuration too (`VITE_MAP_*`, see `.env.example`; decision DD-1, `docs/research/map-sources.md`): hosted OpenFreeMap and Mapterhorn are for synthetic exercises only (OQ-012). MapLibre is pinned to 5.x because `@deck.gl/mapbox` 9.4 reads `map.transform`, which MapLibre 6 no longer exposes (OQ-013).

## Performance measurements

- **Rendering frame rate (NFR-106, S1-12):** `scripts/measure-fps.ts` — method and results in [docs/performance/c2-rendering.md](../../docs/performance/c2-rendering.md) (all 4 scenarios exceed the 60 FPS target on the reference workstation with 50 participants).
- **Location display latency (NFR-101, S2-21):** `scripts/measure-latency.ts` — method and results in [docs/performance/c2-latency.md](../../docs/performance/c2-latency.md) (with 50 simulated searchers and the 500 ms position batching window, server-receive to C2-display latency is **p50 = 656 ms, p95 = 946 ms ≤ 2,000 ms**).

`typecheck`, `lint`, `test`, and `build` first build `@sar/contracts` and `@sar/api-client` (their generated types, validators, and snapshot clients are used from `dist`).
