# C2 Web Conventions

| Field | Value |
|---|---|
| Document | docs/conventions/c2-web.md |
| Version | v0.3 (approved with PR #23; spike results of S1-03 added) |
| Date | 2026-11-25 |
| Applies to | `apps/c2-web`. For `apps/mobile` (ADR-0010) only the structure, state-separation, i18n and testing rules apply; the CSS and map rules are web-only. |
| Binding sources | ADR-0008, ADR-0009, ADR-0017, ADR-0004, ADR-0012; architecture §7.1; SRS NFR-106, NFR-107, NFR-904, NFR-1001 to NFR-1003 |

This document turns the C2 decisions into rules a developer or an AI agent can follow and a tool can check. References look like "§5 rule 3". Section 11 lists every rule that can be automated with the check that enforces it and the task that introduces it; rules that no tool can check are tagged `review`. Section 12 lists the choices that need your approval (DD-2). Tool behavior named in section 11 (plugins, rule options) is confirmed in a short spike at the start of S1-03; where a tool turns out not to cover a rule, the rule stays and the row changes to a different check or to `review`.

---

## 1. Stack

| Concern | Choice | Source |
|---|---|---|
| Language | TypeScript, `strict`, `noUncheckedIndexedAccess`, no `any` | ADR-0008 |
| Build and dev server | Vite | ADR-0008 |
| UI | React | ADR-0008 |
| Map | MapLibre GL JS through `react-map-gl/maplibre`, deck.gl React bindings, **only inside `map-rendering`** | ADR-0009 |
| Contracts | `@sar/contracts` (generated types and validators); `@sar/api-client` (`packages/api-client`, generated from the OpenAPI specs; created when the first request/response screen needs it, Sprint 2) | ADR-0004, ADR-0008, ADR-0012 |
| Live transport | `@microsoft/signalr` (HubFeed, Sprint 2), only inside `live-feed` | ADR-0005 |
| i18n | i18next + react-i18next; resources in `packages/i18n` | ADR-0008, ADR-0017 |
| Supporting libraries | See section 12 (DD-2): state, routing, components, styling, animation, tests | proposed |

---

## 2. Folder Structure

```
apps/c2-web/
  index.html
  vite.config.ts
  src/
    main.tsx                  composition root: creates the feed, the stores, mounts the app
    features/                 one folder per architecture module (architecture §7.1)
      app-shell/              layout, routing, login, language switch, theme, EXERCISE banner
      live-feed/              LiveIncidentFeed interface, MockFeed, HubFeed (Sprint 2)
      incident-state/         client state built from snapshots and sequenced deltas
      map-layers/             engine-neutral layer descriptors (view models)
      map-rendering/          the only module that imports MapLibre and deck.gl
      panels/                 participant list and details, subject, task, summary
      alerts/                 critical overlay, warnings, info toasts
      commands/               use of the generated client, conflict handling (FR-709)
      event-log/              log view, filters, manual entries
    shared/                   code with no feature knowledge
      ui/                     design-system primitives (buttons, panels, icons)
      styles/                 design tokens (CSS variables), global styles
      ui-state/               UI-only store: selection, camera request, layer visibility (section 4)
      lib/                    pure helpers (formatting, ids, clock, config)
    test/                     test utilities and setup (not shipped)
```

Rules:

1. **Feature folder layout.** Inside `features/<name>/`: `index.ts` is the public API; everything else is internal. Typical internals: `components/`, `hooks/`, `model/` (pure logic), `*.test.ts(x)` next to the file under test, `*.module.css` next to its component.
2. **Public index.** A feature exports from `index.ts` only what other features need: components, hooks, types, factory functions. Nothing else is importable from outside the folder. `live-feed` exports the `LiveIncidentFeed` interface, `createFeed`, and types; `MockFeed` and `HubFeed` are internal.
3. **No cross-feature deep imports.** Import `../live-feed`, never `../live-feed/mock-feed`. Within one feature, relative imports are free.
4. **No barrel files** other than a feature's `index.ts` and `shared/ui/index.ts`, to keep imports explicit and tree-shaking effective.
5. **File names** are `kebab-case`; React components are named exports `PascalCase` (no default exports); one component per file; hooks start with `use`.
6. **`shared/` never imports `features/`.** `features/` may import `shared/`.
7. **Generated code** (`@sar/contracts`, `@sar/api-client`) is imported from its package, never copied, never edited.
8. **Composition root.** `main.tsx` and `features/app-shell` are the only places allowed to know several features at once (section 2.2). `main.tsx` is not a feature and is exempt from the table below.

### 2.1 Allowed imports between features

This table is the **import graph**: "may import" means a module may have an `import` from the listed places. Architecture §7.1 draws the **data flow** (`LAYERS --> MAPR`, `FEED --> STATE`); the arrows run the other way where a consumer imports its producer. The source of truth for enforcement is `.dependency-cruiser.cjs` (S1-03); if it differs from this table, the config wins and this table is corrected in the same PR.

| Feature | May import (besides `shared` and `@sar/contracts`, always allowed) |
|---|---|
| `live-feed` | `@sar/api-client` (snapshot loading), `@microsoft/signalr` |
| `incident-state` | `live-feed` (the `LiveIncidentFeed` type only) |
| `map-layers` | `incident-state` |
| `map-rendering` | `map-layers` (descriptor types), MapLibre, react-map-gl, deck.gl and related map libraries |
| `panels` | `incident-state`, `map-layers` (legend and descriptor types, never `map-rendering`), `commands`, `auth` |
| `alerts` | `incident-state`, `commands`, `auth` |
| `event-log` | `incident-state`, `commands`, `auth` |
| `incidents` | `incident-state`, `commands`, `auth` (Sprint 5) |
| `commands` | `@sar/api-client` |
| `app-shell` | every feature, `packages/i18n` |

Also restricted: Radix and Motion are imported only inside `shared/ui` (section 7 rule 4); `shared/ui-state` is importable by every feature. No cycles.

### 2.2 Who connects the pieces

Features cannot import each other freely, so wiring has one named owner:

1. `app-shell` contains the **`MapView` container**. It reads descriptors from `map-layers` (through `incident-state` selectors), renders the component of `map-rendering`, and connects the callbacks: `onSelect(participationId)` writes `ui-state`; a camera request in `ui-state` calls the `focus` command of `map-rendering`; drawing results (FR-707, later) go to `commands`.
2. **`map-rendering` never imports `commands`** (or any feature other than `map-layers`). Everything it needs to say leaves as a callback.
3. The **layer legend** model (entries, order, default visibility) belongs to `map-layers`; the `LayerLegend` component belongs to `panels`; visibility is stored in `ui-state`.
4. `main.tsx` creates the feed (`createFeed`), the stores, and mounts `app-shell`.

---

## 3. The Feed Is Injected

(S1-05; ICD-002 sections 1 and 6.)

1. `live-feed` exports the `LiveIncidentFeed` interface and a factory (`createFeed(config)`) that returns a mock or a real feed. The choice is made once, in `main.tsx`, from configuration.
2. `incident-state` receives a `LiveIncidentFeed` instance when its store is created. `MockFeed` and `HubFeed` are not exported from the `live-feed` index at all, so no other module can import them, and no module outside `live-feed` knows which one runs (S1-05 AC 3). A unit test asserts the export surface of the index.
3. `MockFeed` plays a fixture deterministically: time comes from an injected clock, never from `Date.now()` or `setTimeout` called directly in feature code.
4. Every message that enters the app is typed by `@sar/contracts` (`AnyLiveMessage`). Fixtures are validated by `sar-validate-fixture` in CI.
5. **The interface (S1-05).** `LiveIncidentFeed` has three methods: `describe()` (the incident id and the streams the feed serves), `subscribe(handler)` (start live messages; the consumer buffers them while a snapshot loads), and `loadSnapshot(stream)` (the recovery path of ICD-002 section 1). Messages and snapshots are the generated contract types.
6. **Sequencing lives in `incident-state`** (`createIncidentStore(feed)`), per stream: buffer while the snapshot loads, apply `seq > asOfSeq` in order, ignore duplicates, reload the snapshot on a gap or on `stream.resync-required.v1`. Bounds and defaults beyond ICD-002 are recorded in OQ-011. Components read through `useIncidentSelector` with a selector that returns a primitive or a stable reference.
7. **The mode of the open incident** (`exercise`, `real`) comes from the incident store, not from configuration. While it is unknown the incident screens show a neutral notice and never a banner (FR-217, OQ-010).

---

## 4. Server State, Live State, UI State

Three kinds of state, three homes. Never mix them in one store. Selection, camera and layer visibility are UI state, so they live in `shared/ui-state`, not in the incident store.

| Kind | What | Home | Rules |
|---|---|---|---|
| **Live incident state** | Participants, positions, communication status, incident, search area, coverage, built from snapshots and sequenced deltas | `incident-state` store (Zustand vanilla store, exposed through selectors) | Written only by the sequencing logic of `incident-state` (apply snapshot, apply delta, gap detection, resync). Components read through selectors and never write; user intent (selection, camera) goes to `ui-state`. |
| **Server state** | Request/response data: command results, details loaded on demand (participant details, raw tracks, later admin screens) | TanStack Query | Query keys are defined next to the hook that uses them; mutations go through `commands`; a 409 shows the conflict notice and invalidates the affected queries (ADR-0015, FR-709). |
| **UI state** | Selected participant, camera request, layer visibility (shared by several features); open panels and other local state | Local component state first. State that two features need lives in `shared/ui-state`: a separate small Zustand store with its own explicit actions (`select`, `focus`, `setLayerVisible`), keyed by generic ids and engine-neutral targets (`participant:<id>`, `search-area`). It is **not** part of `incident-state`. | UI state is never persisted except language and theme (localStorage, wrapped in try/catch). `ui-state` does not import features. |

Rules:

1. State shape is derived from contract types, not redefined. A participant in the store is built from `ParticipantSummary`, `TelemetrySnapshotItem`, and `ParticipantPosition`.
2. Store updates are immutable and batched per incoming message; position messages are already batched by the gateway (500 ms, ICD-002 §5.1).
3. A selector returns stable references (memoized). Components subscribe to the smallest slice they need; lists subscribe to ids, rows subscribe to their own entity.
4. No `useEffect` to copy state from one store into another. Derive with selectors.
5. Time-dependent display ("time since last update") is derived from an injected clock hook that ticks once per second, never from per-component timers.
6. No hand-written HTTP calls (ADR-0008 item 4). `fetch`, `XMLHttpRequest`, `WebSocket` (including `window.fetch` and `globalThis.fetch`) and `@microsoft/signalr` are used only inside `live-feed`; `@sar/api-client` is the only code that talks HTTP to the backend and is used by `commands` and `live-feed`.

---

## 5. Map-Engine Isolation (ADR-0009)

1. **Only `map-rendering` imports `maplibre-gl`, `react-map-gl`, `deck.gl`, `@deck.gl/*`, `@luma.gl/*`, and `@math.gl/*`.** Replacing the engine means replacing this folder only.
2. `map-layers` produces **engine-neutral descriptors**: plain data (GeoJSON, ids, style tokens, selection, camera targets). No class, function, or type from a map library appears in a descriptor or in the public index of `map-layers` or `map-rendering`.
3. `map-rendering` exports components and a small command interface (`focus(target)`, `setCamera`), not engine objects. Events leave as plain callbacks: `onSelect(participationId)`, `onViewChange(view)`.
4. **Animation** between received positions happens inside `map-rendering`, in a render loop (deck.gl transitions or an interpolation in `requestAnimationFrame`), **not through React state per frame**. It never extrapolates beyond the last received position (FR-703 AC 2).
5. **Critical alerts render in the DOM above the map canvas** (`alerts`, ADR-0009 item 5, NFR-107), mounted outside the map component tree so map work never delays them.
6. Visual effects never hide alerts, participant symbols, or coverage (NFR-904 AC 2). Layer order is defined in one place (`map-layers`).
7. Map data sources (tiles, terrain) are configuration (`shared/lib/config`), never string literals in components (DD-1, S1-01).
8. **Colors in descriptors are token names**, not literals. deck.gl needs numeric RGBA, so `map-rendering` resolves a token name to RGBA through one helper in `shared/styles` that reads the CSS variables.
9. **No engine types leak.** The public index of `map-layers` and `map-rendering` re-exports nothing from a map library, and no exported signature mentions a map-library type (§5 rule 2).

---

## 6. Internationalization and RTL (ADR-0017, NFR-1001 to NFR-1003)

1. **No display text in code.** Every user-visible string comes from a translation resource through `t('key')`. This includes `aria-label`, `title`, placeholders, and map labels.
2. **Resources** live in `packages/i18n` (shared with the mobile app): `he` and `en` today, one namespace per feature plus `common` and `codes`. The list of supported languages is derived from the resource files, so adding a language needs no code change (NFR-1002 AC 1); a test adds a dummy language resource set and checks that the app offers it. Key pattern: `<feature>.<area>.<name>`, for example `panels.participant.timeSinceUpdate`.
3. **Backend codes are translated by the client** (ADR-0017). Reason codes, enum and catalog values map to `codes.<catalog>.<code>` (for example `codes.commStatus.no-comms`, `codes.reason.batch.too-large`). An unknown code renders the code itself, never an empty string.
4. **All languages are complete.** A key missing in any supported language fails CI. Every code that appears in the contract schemas and examples must have a translation in every supported language (ADR-0017 item 2).
5. **Direction follows the language.** The initial language is the device language (a stored user choice wins; NFR-1001). The language switch sets `<html lang>` and `<html dir>` at runtime, without reload (S1-03 AC 1). Components never read the language to decide layout; they rely on `dir`.
6. **Logical CSS properties only.** `margin-inline-start`, `padding-inline`, `inset-inline-end`, `text-align: start`, `border-start-start-radius`; never `left`, `right`, `margin-left`, `padding-right`, `text-align: left`, `float: left`. Flex and grid follow `dir` automatically. Slide-in animations use a direction helper in `shared/ui` (`slideFrom('start' | 'end')`, which reads `dir`), never physical `x` or `translateX` values, so a panel enters from the correct edge in both languages.
7. **Icons and arrows** that carry direction (chevrons, back arrows) are mirrored in RTL through the shared `Icon` component's `mirrorInRtl` prop; symbols without direction (warning, battery, play) are not mirrored.
8. **Bidirectional text.** Free text entered by users (names, instructions, log entries) is rendered inside `<bdi>` or `dir="auto"`, so a Hebrew name inside an English sentence and the reverse display correctly.
9. **Numbers, units, and time.** Format with `Intl` using the active language, through the helpers in `shared/lib/format` (no bare `toLocaleString` or `Intl` calls elsewhere). Units are metric. Times arrive in UTC (strict `Time`) and are displayed in the user's local time zone (NFR-1003). Coordinates are shown in a fixed LTR format.
10. **Do not concatenate translated fragments.** Use interpolation and plurals (`t('key', { count })`), because word order differs between languages.
11. **Test both directions.** Every component with layout logic is tested in `he`/RTL and `en`/LTR (section 9).

---

## 7. Styling and Components

1. **Design tokens** (colors, spacing, radii, shadows, motion durations, z-index layers) are CSS variables in `shared/styles`. The dark theme is the default; tokens are the only place color literals appear.
2. **Contrast.** Text and essential symbols meet 4.5:1 against their background (NFR-904). Token pairs that are used for text are listed with their ratio in the tokens file and checked by a script in CI.
3. **Component styles** are CSS Modules next to the component. No inline style objects for layout, no global selectors outside `shared/styles`.
4. **Primitives** (`shared/ui`) wrap the headless component library (section 12) so feature code never imports it directly.
5. **Z-index** values come from tokens (`--z-map`, `--z-panels`, `--z-alerts`, `--z-critical`); nothing else sets `z-index`.
6. **Motion** respects `prefers-reduced-motion` (`MotionConfig reducedMotion="user"` in `app-shell`, plus a `@media (prefers-reduced-motion)` rule for CSS animations); no essential information is carried by motion alone.
7. Radix and Motion are imported only inside `shared/ui`; features use the wrappers.
8. **Visual direction.** Layout, glass surfaces, map look, role badges, and motion follow `docs/design/ui-direction.md`. Icons (`@tabler/icons-react`) are imported only inside `shared/ui`, like Radix and Motion; the UI font is self-hosted (`@fontsource/heebo`), never loaded from an external host.

---

## 8. Performance Rules (NFR-106, NFR-107)

1. The map render loop does not run React renders per frame. Positions flow store → selector → descriptor → `map-rendering` → GPU layer data.
2. Descriptors are memoized; an unchanged participant keeps the same object identity, so layer updates stay incremental.
3. Lists with more than 100 rows are virtualized.
4. No work in render proportional to the participant count other than the visible rows.
5. Heavy computation (none planned for Sprint 1) moves to a worker, not the main thread.
6. The Sprint 1 FPS measurement (S1-12) is the acceptance check; regressions are tracked there, not guessed.

---

## 9. Testing Rules (ADR-0008 item 6, ADR-0012 §8)

1. **Tests are part of Definition of Done.** Logic is unit-tested; components with behavior get component tests.
2. **Unit tests** (Vitest) for `model/` code and stores: sequencing (in order, duplicate, gap, resync), selectors, formatting. `incident-state` tests run against fixtures validated by `@sar/contracts`.
3. **Component tests** (React Testing Library) query by role and accessible name, not by class or test id unless there is no alternative. Layout-relevant components are rendered in both `he`/RTL and `en`/LTR with a shared helper `renderWithLocale(ui, { lang })`.
4. **Deterministic.** No real timers, no real network, no `Math.random`. Time comes from the injected clock (`shared/lib/clock` is the only place that calls `Date.now`, `new Date()`, `setTimeout`, or `setInterval`); fixtures are seeded.
5. **Map code** is tested at the boundary: descriptors (`map-layers`) are plain data and fully unit-tested; `map-rendering` is tested for its props mapping, not by rendering WebGL in jsdom.
6. **Architecture tests** (section 11) run in CI on every PR and fail on a forbidden import.
7. **Fixtures** used by tests are validated by `sar-validate-fixture` before use; an invalid fixture fails the test run.
8. **End-to-end tests** (Playwright) are introduced with the first full C2 flow (DD-15), not in Sprint 1.
9. Test files sit next to the code (`*.test.ts(x)`); shared helpers live in `src/test/`.

---

## 10. Security and Quality

1. No secrets in the bundle. Configuration is `import.meta.env` values prefixed `VITE_`, documented in `.env.example`; **`VITE_` values are public, so never put a secret in one**.
2. User text is never injected as HTML (`dangerouslySetInnerHTML` is forbidden).
3. Capabilities received from the server only hide or disable UI; they never enforce (ADR-0013). Components check `can('tasks.manage')`, never role names.
4. Accessibility: interactive elements are keyboard reachable, have accessible names, and have visible focus (S1-07 AC 2, NFR-904).

---

## 11. Rules That Can Be Automated

"Introduced by" is the task that adds the check. A `review` row has no tool and is covered by the reviewer subagent and PR review.

**Spike results (S1-03).** Every row marked S1-03 is implemented in `apps/c2-web` and has a test that proves it catches what it claims (`src/test/lint-rules.test.ts`, `stylelint-rules.test.ts`, `architecture-rules.test.ts`, 81 cases). What the spike found:

- **A14** works with `eslint-plugin-i18next` (`mode: jsx-only`, `jsx-attributes.include: aria-label, title, placeholder, alt`); the fallback with `no-restricted-syntax` was not needed.
- **A15** works with `stylelint-use-logical-spec` v6 on Stylelint 18. It also rewrites viewport units (`vh` becomes `vb`) and physical radii and borders, so the separate `property-disallowed-list` was dropped. The value rules for `text-align`, `float`, and `clear` stay. The known gaps (physical keywords in `background-position`, `transform-origin`, `translateX`) are pinned by a test and remain review-only.
- **A1 to A8** work with dependency-cruiser. Type-only and dynamic imports are counted. The config has no `tsConfig` option because the hoisted TypeScript of the repository is 4.9.5 (pulled in by the AsyncAPI CLI) and cannot read the app's tsconfig; imports in the app are relative or package imports, so path mappings are not needed. Workspace packages (`@sar/*`) are treated as leaves.
- **Versions.** ESLint is 9 (not 10) because `eslint-plugin-react` and `eslint-plugin-jsx-a11y` do not support ESLint 10 yet; `eslint-plugin-unicorn` is 65 for the same reason. Vite 8 and Vitest 5 are used together (one Vite version; `@vitejs/plugin-react` 6).
- **A23 to A25** are in `packages/i18n`: resources are generated from `locales/<language>/` (a new language is a new folder, no code), with a drift check.

| # | Rule | Check | Introduced by |
|---|---|---|---|
| A1 | Only `map-rendering` imports map libraries: `maplibre-gl` (including its CSS), `react-map-gl`, `deck.gl`, `@deck.gl/*`, `@luma.gl/*`, `@math.gl/*`, `@vis.gl/*`, `@loaders.gl/*`, `pmtiles` (§5 rule 1) | dependency-cruiser `map-libs-only-in-map-rendering`, with `tsPreCompilationDeps` and `tsConfig` set so type-only and dynamic imports count; ESLint `no-restricted-imports` for editor feedback | S1-03 |
| A2 | Feature imports go through the public index; `MockFeed` and `HubFeed` are not importable (§2 rule 3, §3 rule 2) | dependency-cruiser `no-deep-feature-imports`; unit test of the `live-feed` export surface | S1-03, S1-05 |
| A3 | Allowed imports between features (§2.1) | dependency-cruiser allowed-list rules in `.dependency-cruiser.cjs` (source of truth) | S1-03 |
| A4 | No import cycles | dependency-cruiser `no-circular` | S1-03 |
| A5 | `shared` and `ui-state` never import `features` (§2 rule 6, §4) | dependency-cruiser | S1-03 |
| A6 | HTTP, WebSocket, SignalR only in `live-feed` and `@sar/api-client` (§4 rule 6) | ESLint `no-restricted-globals` and `no-restricted-properties` (covers `window.fetch`, `globalThis.fetch`), `no-restricted-imports` for `@microsoft/signalr`, with file overrides | S1-03 |
| A7 | Radix and Motion only inside `shared/ui` (§7 rule 7) | dependency-cruiser | S1-03 |
| A8 | `map-rendering` and `map-layers` indexes re-export nothing from map libraries (§5 rule 9, import part) | dependency-cruiser rule on the two `index.ts` files | S1-03 |
| A9 | TypeScript strict, no `any` | `tsc --noEmit` with strict flags; typescript-eslint `no-explicit-any` | S1-03 |
| A10 | No unused files, exports, or dependencies | knip | S1-03 |
| A11 | Named exports only, kebab-case file names, one component per file, no barrels outside the allowed ones (§2 rules 4, 5) | ESLint `import/no-default-export` (overrides for `vite.config.ts`, `vitest.config.ts`, `React.lazy` wrappers), `unicorn/filename-case`, `react/no-multi-comp`, barrel-file plugin with the two exceptions | S1-03 |
| A12 | Hooks rules and effect dependencies | `eslint-plugin-react-hooks` | S1-03 |
| A13 | Accessibility basics (labels, roles, alt text) | `eslint-plugin-jsx-a11y` | S1-03 |
| A14 | No display text in code (§6 rule 1) | `eslint-plugin-i18next` `no-literal-string` (JSX text and the attributes `aria-label`, `title`, `placeholder`, `alt`) or, if the spike shows it unusable, `no-restricted-syntax` selectors for those attributes plus `react/jsx-no-literals` for JSX text. **Known gap:** strings outside JSX (toasts, hook arguments, `document.title`, map labels) are `review` | S1-03 |
| A15 | Logical CSS only (§6 rule 6) | Stylelint with a maintained logical-properties plugin (candidates `stylelint-use-logical-spec`, `stylelint-plugin-logical-css`; chosen in the spike) plus `property-disallowed-list` for `left`, `right`, `margin-left`, `padding-right`, `border-left-*`, `border-top-left-radius` and the other physical longhands, and `declaration-property-value-disallowed-list` for `text-align`, `float`, `clear` with `left` or `right`. **Known gap:** physical keywords in `background-position`, `transform-origin`, `object-position`, and `translateX` are `review` | S1-03 |
| A16 | Colors only in tokens; `z-index` only from tokens (§7 rules 1, 5) | Stylelint `color-no-hex`, `color-named: never`, `function-disallowed-list` (`rgb`, `rgba`, `hsl`, `hsla`, `hwb`, `lab`, `lch`, `oklab`, `oklch`, `color`) and `property-disallowed-list: z-index` outside `shared/styles`; `no-restricted-syntax` for color-like literals in TS outside the token helper | S1-03 |
| A17 | CSS Modules, no inline layout styles (§7 rule 3) | ESLint `no-restricted-syntax` on the `style` JSX attribute (also on custom components), with an override for `shared/ui` and for objects that contain only CSS variables (the ban is total until `shared/ui` exists; the override is added with it) | S1-03 |
| A18 | `dangerouslySetInnerHTML` forbidden (§10 rule 2) | ESLint `react/no-danger` | S1-03 |
| A19 | No direct time or randomness in feature code and tests (§3 rule 3, §9 rule 4) | ESLint `no-restricted-properties` / `no-restricted-syntax` for `Date.now`, `new Date()` without arguments, `setTimeout`, `setInterval`, `Math.random`, outside `shared/lib/clock` | S1-03 |
| A20 | Formatting through helpers (§6 rule 9) | ESLint `no-restricted-properties` for `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString`, and a restriction on `Intl.*` outside `shared/lib/format` | S1-03 |
| A21 | Map tile and terrain URLs are configuration (§5 rule 7) | ESLint `no-restricted-syntax` for string literals matching `^https?://` outside `shared/lib/config` and tests | S1-07 |
| A22 | Tests query by role, not by test id (§9 rule 3) | `eslint-plugin-testing-library` (`prefer-screen-queries`) plus a restriction on `getByTestId` with a documented exception list | S1-03 |
| A23 | All supported languages have the same keys; no unused or missing keys (§6 rule 4) | script in `packages/i18n` comparing resources and extracting keys from source | S1-03 |
| A24 | Every code in the contract schemas and examples has a translation in every language (§6 rule 3) | script in `packages/i18n` reading `contracts/`: property names that reference `Code` or `ReasonCode`, and kebab-case `const` discriminators, looked up as values in the valid examples; keys are `codes:<property>.<value>` | S1-03, extended with each contract change |
| A25 | A new language needs only resource files (§6 rule 2) | test that registers a dummy language resource set | S1-03 |
| A26 | Contrast of token pairs used for text is at least 4.5:1 (§7 rule 2) | script over the tokens file | S1-03 (NFR-904 AC 4) |
| A27 | Fixtures validate against the contracts (§3 rule 4, §9 rule 7) | `sar-validate-fixture` over fixture files as an explicit CI step | S1-06 |
| A28 | Generated code is up to date | `generate:check` of `@sar/contracts` (done); of `@sar/api-client` when it exists | done, Sprint 2 |
| A29 | Layout in both directions (§6 rule 11) | component tests with `renderWithLocale` in `he`/RTL and `en`/LTR | S1-03 helper, then every component |
| A30 | Format | Prettier `format:check` (done) | done |
| R1 | No animation extrapolation, no per-frame React state (§5 rule 4, §8 rule 1) | `review`; covered by the S1-08 acceptance tests | S1-08 |
| R2 | Critical alerts live in the DOM above the canvas (§5 rule 5) | `review`, plus a component test that the overlay is not a descendant of the map container | alerts sprint |
| R3 | Capabilities, not role names (§10 rule 3) | `review` | always |
| R4 | No map-library type appears in an exported signature of `map-layers` or `map-rendering` (§5 rule 9, signature part) | `review` | always |
| R5 | Performance and state hygiene: §4 rules 2 to 5, §8 rules 2 to 5 (memoized selectors, virtualized long lists, no state copying effects) | `review`, measured by S1-12 | always |
| R6 | §5 rules 2, 3, 6; §6 rules 5, 7, 8, 10; §10 rules 1, 4 (descriptor purity, callbacks only, layer order, icon mirroring, `<bdi>`, interpolation, no secrets, keyboard access) | `review` | always |

## 12. Decisions Needing Approval (DD-2)

Recommendations with the main alternative. Versions are pinned in S1-03.

| Concern | Recommendation | Why | Main alternative |
|---|---|---|---|
| **Live state** | Zustand (vanilla store + selectors) for `incident-state` and the small UI slice | Tiny, framework-independent store that the feed and tests drive without React; selector subscriptions suit many fast updates | Redux Toolkit (more ceremony, bigger), Jotai |
| **Server state** | TanStack Query | Caching, invalidation after 409 conflicts, retries; keeps request/response data out of the live store | Plain fetch hooks (rebuilds the same features) |
| **Routing** | React Router | Sufficient for the shell (login, incident screens), widely known | TanStack Router (more type safety, newer) |
| **Components** | Radix UI primitives (headless) wrapped in `shared/ui`, styled with CSS Modules and tokens | Accessible, keyboard and RTL aware, no visual opinions, so the cinematic dark look stays ours | MUI or Ant Design (heavy, hard to restyle, RTL quirks) |
| **Styling** | CSS Modules + CSS variables; Stylelint with logical properties | Zero runtime, simple RTL, easy to lint (A13, A14) | Tailwind (utility classes make logical-property linting harder), CSS-in-JS (runtime cost) |
| **Animation** | Motion (the successor of Framer Motion) for DOM panels and transitions; map animation inside `map-rendering` | Declarative slide-in panels with reduced-motion support | CSS transitions only (less control over enter/exit) |
| **Tests** | Vitest + React Testing Library + jsdom; Playwright later (DD-15) | Same config as Vite, fast, good TypeScript support | Jest (extra transform setup) |
| **Architecture checks** | dependency-cruiser (+ ESLint `no-restricted-imports` for fast feedback) | Declarative graph rules, cycles, folder boundaries, runs in CI | `eslint-plugin-boundaries` (works, less expressive for cycles and reports) |
| **Lint stack** | typescript-eslint, eslint-plugin-react-hooks, jsx-a11y, import, unicorn, react; Stylelint | Covers section 11 | — |
| **i18n** | i18next + react-i18next | Already decided in ADR-0008 | — |

**Adoption note (2026-11-29, Sprint 6-UI planning):** Radix UI and Motion were not installed in Sprints 1–6; they are adopted in S6U-02 as recommended above. Icons (Tabler Icons, MIT) and the UI font (Heebo, SIL OFL) are added in S6U-01; their pinned versions and licences are recorded in this table by that task.

**Pinned versions and licences of the Sprint 6-UI libraries** (S6U-01 and S6U-02):

| Package | Version | Licence | Use |
|---|---|---|---|
| `@tabler/icons-react` | 3.53.0 | MIT | DOM icons, only inside `shared/ui` (`Icon`) |
| `motion` | 14.14.0 | MIT | Enter and leave animations, only inside `shared/ui` (`SlideIn`, `CrossFade`, `MotionProvider`) |
| `@radix-ui/react-dialog` | 1.3.1 | MIT | `Dialog` |
| `@radix-ui/react-tooltip` | 1.4.1 | MIT | `Tooltip` |
| `@radix-ui/react-popover` | 1.3.1 | MIT | `Popover` |
| `@radix-ui/react-toolbar` | 1.2.1 | MIT | `Toolbar` (roving focus) |
| `@fontsource/heebo` | 5.3.0 | SIL OFL 1.1 (font) | UI font, weights 400, 500, 600, self-hosted (no external font request) |

A root `react@19.3.1` dev dependency keeps one React at the repository root: the AsyncAPI tooling hoisted React 18 there, and UI libraries that list React as a peer would otherwise resolve it.

All recommended libraries are open source under permissive licences (MIT, BSD, or Apache 2.0), consistent with CON-2; S1-03 records the licence of each pinned version. Decisions that change contracts or module boundaries need their own ADR (ADR-0008 item 7). None of the choices above do; the one structural choice that touches the module list (UI state in `shared/ui-state`) is recorded as an open question (section 13). After approval, DD-2 in `docs/architecture.md` §14 points here.

---

## 13. Open Points

| # | Point | Resolution plan |
|---|---|---|
| C2C-OP-1 | UI state lives in `shared/ui-state`, a store outside the module list of architecture §7.1 | **Resolved** 2026-11-26 (OQ-009): accepted; architecture §7.1 v0.9.4 shows `shared/ui-state`. |
| C2C-OP-2 | Architecture §7.1 draws `map-rendering --> commands` and does not draw `alerts --> commands` or `event-log --> commands`. This document routes map commands through callbacks wired in `app-shell` (section 2.2) and allows `commands` for `alerts` and `event-log` | **Resolved** 2026-11-26 (OQ-009): accepted; the architecture §7.1 diagram was updated to match this document. |
| C2C-OP-3 | Exact plugins and options for A14, A15, A16 (see "Known gap") | Resolved in S1-03: see the spike results in section 11. |
| C2C-OP-4 | Timing of `@sar/api-client` (needed once the first REST screen or HubFeed snapshot loading exists) | Sprint 2 task; until then `live-feed` has no HTTP code. |
