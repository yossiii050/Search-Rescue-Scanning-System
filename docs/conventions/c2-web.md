# C2 Web Conventions

| Field | Value |
|---|---|
| Document | docs/conventions/c2-web.md |
| Version | Draft v0.1 (for Product Owner approval; backlog S1-02) |
| Date | 2026-11-25 |
| Applies to | `apps/c2-web` (the same feature structure, lint, i18n and RTL rules apply to `apps/mobile` where relevant, ADR-0010) |
| Binding sources | ADR-0008, ADR-0009, ADR-0017, ADR-0004, ADR-0012; architecture §7.1; SRS NFR-106, NFR-107, NFR-904, NFR-1001 to NFR-1003 |

This document turns the C2 decisions into rules a developer or an AI agent can follow and a tool can check. Section 11 lists every rule that can be automated with the check that enforces it. Section 12 lists the choices that need your approval (DD-2).

---

## 1. Stack

| Concern | Choice | Source |
|---|---|---|
| Language | TypeScript, `strict`, `noUncheckedIndexedAccess`, no `any` | ADR-0008 |
| Build and dev server | Vite | ADR-0008 |
| UI | React | ADR-0008 |
| Map | MapLibre GL JS through `react-map-gl/maplibre`, deck.gl React bindings, **only inside `map-rendering`** | ADR-0009 |
| Contracts | `@sar/contracts` (generated types and validators), generated API client | ADR-0004, ADR-0008 |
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
      commands/               generated client use, conflict handling (FR-709)
      event-log/              log view, filters, manual entries
    shared/                   code with no feature knowledge
      ui/                     design-system primitives (buttons, panels, icons)
      styles/                 design tokens (CSS variables), global styles
      lib/                    pure helpers (formatting, ids, clock)
    test/                     test utilities and setup (not shipped)
```

Rules:

1. **Feature folder layout.** Inside `features/<name>/`: `index.ts` is the public API; everything else is internal. Typical internals: `components/`, `hooks/`, `model/` (pure logic), `*.test.ts(x)` next to the file under test, `*.module.css` next to its component.
2. **Public index.** A feature exports from `index.ts` only what other features need: components, hooks, types, factory functions. Nothing else is importable from outside the folder.
3. **No cross-feature deep imports.** Import `../live-feed`, never `../live-feed/mock-feed`. Within one feature, relative imports are free.
4. **No `index.ts` barrels elsewhere** (`shared/ui` has one index; other folders do not), to keep imports explicit and tree-shaking effective.
5. **File names** are `kebab-case`; React components are named exports `PascalCase` (no default exports); one component per file; hooks start with `use`.
6. **`shared/` never imports `features/`.** `features/` may import `shared/`.
7. **Generated code** (`@sar/contracts`, the API client) is imported from its package, never copied, never edited.

### 2.1 Allowed dependencies between features

An arrow means "may import from". Anything not listed is forbidden. This is the data flow of architecture §7.1 made explicit.

| Feature | May import |
|---|---|
| `live-feed` | `@sar/contracts`, `shared` |
| `incident-state` | `live-feed` (the `LiveIncidentFeed` type only), `@sar/contracts`, `shared` |
| `map-layers` | `incident-state`, `@sar/contracts`, `shared` |
| `map-rendering` | `map-layers` (descriptor types), `shared`, MapLibre, deck.gl, react-map-gl |
| `panels` | `incident-state`, `commands`, `shared`, `@sar/contracts` |
| `alerts` | `incident-state`, `commands`, `shared`, `@sar/contracts` |
| `event-log` | `incident-state`, `commands`, `shared`, `@sar/contracts` |
| `commands` | `@sar/contracts`, the generated API client, `shared` |
| `app-shell` | every feature (it is the composition layer), `packages/i18n` |

No cycles. Selection and camera requests travel through `incident-state` (UI slice), not through direct calls between `panels` and `map-rendering`.

---

## 3. The Feed Is Injected

(S1-05; ICD-002 sections 1 and 6.)

1. `live-feed` exports the `LiveIncidentFeed` interface and a factory (`createFeed(config)`) that returns `MockFeed` or `HubFeed`. The choice is made once, in `main.tsx`, from configuration.
2. `incident-state` receives a `LiveIncidentFeed` instance when its store is created. It never imports `MockFeed` or `HubFeed`, and no other feature knows which one runs ("no module outside `live-feed` knows whether the feed is mock or real", S1-05 AC 3).
3. `MockFeed` plays a fixture deterministically: time comes from an injected clock, never from `Date.now()` or `setTimeout` called directly in feature code.
4. Every message that enters the app is typed by `@sar/contracts` (`AnyLiveMessage`). Fixtures are validated by `sar-validate-fixture` in CI.

---

## 4. Server State, Live State, UI State

Three kinds of state, three homes. Never mix them in one store.

| Kind | What | Home | Rules |
|---|---|---|---|
| **Live incident state** | Participants, positions, communication status, incident, search area, coverage, built from snapshots and sequenced deltas | `incident-state` store (Zustand vanilla store, exposed through selectors) | Written only by the sequencing logic of `incident-state` (apply snapshot, apply delta, gap detection, resync). Components read through selectors; they never write. |
| **Server state** | Request/response data: command results, details loaded on demand (participant details, raw tracks, later admin screens) | TanStack Query | Query keys are defined next to the hook that uses them; mutations go through `commands`; a 409 shows the conflict notice and invalidates the affected queries (ADR-0015, FR-709). |
| **UI state** | Selected participant, open panels, layer toggles, camera request, language, theme | Component state first; a small `ui` slice in `incident-state` only when two features need it (selection, camera target, layer visibility) | UI state is never persisted except language and theme (localStorage, wrapped in try/catch). |

Rules:

1. State shape is derived from contract types, not redefined. A participant in the store is built from `ParticipantSummary`, `TelemetrySnapshotItem`, and `ParticipantPosition`.
2. Store updates are immutable and batched per incoming message; position messages are already batched by the gateway (500 ms, ICD-002 §5.1).
3. A selector returns stable references (memoized). Components subscribe to the smallest slice they need; lists subscribe to ids, rows subscribe to their own entity.
4. No `useEffect` to copy state from one store into another. Derive with selectors.
5. Time-dependent display ("time since last update") is derived from an injected clock hook that ticks once per second, never from per-component timers.
6. No hand-written HTTP calls. `fetch`, `XMLHttpRequest`, and `WebSocket` are allowed only inside `live-feed` (HubFeed) and the generated client in `commands` (ADR-0008 item 4).

---

## 5. Map-Engine Isolation (ADR-0009)

1. **Only `map-rendering` imports `maplibre-gl`, `react-map-gl`, `deck.gl`, `@deck.gl/*`, `@luma.gl/*`, and `@math.gl/*`.** Replacing the engine means replacing this folder only.
2. `map-layers` produces **engine-neutral descriptors**: plain data (GeoJSON, ids, style tokens, selection, camera targets). No class, function, or type from a map library appears in a descriptor or in the public index of `map-layers` or `map-rendering`.
3. `map-rendering` exports components and a small command interface (`focus(target)`, `setCamera`), not engine objects. Events leave as plain callbacks: `onSelect(participationId)`, `onViewChange(view)`.
4. **Animation** between received positions happens inside `map-rendering`, in a render loop (deck.gl transitions or an interpolation in `requestAnimationFrame`), **not through React state per frame**. It never extrapolates beyond the last received position (FR-703 AC 2).
5. **Critical alerts render in the DOM above the map canvas** (`alerts`, ADR-0009 item 5, NFR-107), mounted outside the map component tree so map work never delays them.
6. Visual effects never hide alerts, participant symbols, or coverage (NFR-904 AC 2). Layer order is defined in one place (`map-layers`).
7. Map data sources (tiles, terrain) are configuration (`shared/lib/config`), never string literals in components (DD-1, S1-01).

---

## 6. Internationalization and RTL (ADR-0017, NFR-1001 to NFR-1003)

1. **No display text in code.** Every user-visible string comes from a translation resource through `t('key')`. This includes `aria-label`, `title`, placeholders, and map labels.
2. **Resources** live in `packages/i18n` (shared with the mobile app): `he` and `en`, one namespace per feature plus `common` and `codes`. Key pattern: `<feature>.<area>.<name>`, for example `panels.participant.timeSinceUpdate`.
3. **Backend codes are translated by the client** (ADR-0017). Reason codes, enum and catalog values map to `codes.<catalog>.<code>` (for example `codes.commStatus.no-comms`, `codes.reason.batch.too-large`). An unknown code renders the code itself, never an empty string.
4. **Both languages are complete.** A key missing in `he` or `en` fails CI. Every code that appears in the contract schemas and examples must have a translation in every supported language (ADR-0017 item 2).
5. **Direction follows the language.** The language switch sets `<html lang>` and `<html dir>` at runtime, without reload (S1-03 AC 1). Components never read the language to decide layout; they rely on `dir`.
6. **Logical CSS properties only.** `margin-inline-start`, `padding-inline`, `inset-inline-end`, `text-align: start`, `border-start-start-radius`; never `left`, `right`, `margin-left`, `padding-right`, `text-align: left`, `float: left`. Flex and grid follow `dir` automatically. Animations that slide in from a side use logical translation (a CSS variable set from `dir`) so a panel enters from the correct edge in both languages.
7. **Icons and arrows** that carry direction (chevrons, back arrows) are mirrored in RTL through the shared `Icon` component's `mirrorInRtl` prop; symbols without direction (warning, battery, play) are not mirrored.
8. **Bidirectional text.** Free text entered by users (names, instructions, log entries) is rendered inside `<bdi>` or `dir="auto"`, so a Hebrew name inside an English sentence and the reverse display correctly.
9. **Numbers, units, and time.** Format with `Intl` using the active language. Units are metric. Times arrive in UTC (strict `Time`) and are displayed in the user's local time zone (NFR-1003). Coordinates are shown in a fixed LTR format.
10. **Do not concatenate translated fragments.** Use interpolation and plurals (`t('key', { count })`), because word order differs between languages.
11. **Test both directions.** Every component with layout logic is tested in `he`/RTL and `en`/LTR (section 9).

---

## 7. Styling and Components

1. **Design tokens** (colors, spacing, radii, shadows, motion durations, z-index layers) are CSS variables in `shared/styles`. The dark theme is the default; tokens are the only place color literals appear.
2. **Contrast.** Text and essential symbols meet 4.5:1 against their background (NFR-904). Token pairs that are used for text are listed with their ratio in the tokens file and checked by a script in CI.
3. **Component styles** are CSS Modules next to the component. No inline style objects for layout, no global selectors outside `shared/styles`.
4. **Primitives** (`shared/ui`) wrap the headless component library (section 12) so feature code never imports it directly.
5. **Z-index** values come from tokens (`--z-map`, `--z-panels`, `--z-alerts`, `--z-critical`); nothing else sets `z-index`.
6. **Motion** respects `prefers-reduced-motion`; no essential information is carried by motion alone.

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
4. **Deterministic.** No real timers, no real network, no `Math.random`. Time comes from the injected clock; fixtures are seeded.
5. **Map code** is tested at the boundary: descriptors (`map-layers`) are plain data and fully unit-tested; `map-rendering` is tested for its props mapping, not by rendering WebGL in jsdom.
6. **Architecture tests** (section 11) run in CI on every PR and fail on a forbidden import.
7. **Fixtures** used by tests are validated by `sar-validate-fixture` before use; an invalid fixture fails the test run.
8. **End-to-end tests** (Playwright) are introduced with the first full C2 flow (DD-15), not in Sprint 1.
9. Test files sit next to the code (`*.test.ts(x)`); shared helpers live in `src/test/`.

---

## 10. Security and Quality

1. No secrets in the bundle; configuration is `import.meta.env` values prefixed `VITE_`, documented in `.env.example`.
2. User text is never injected as HTML (`dangerouslySetInnerHTML` is forbidden).
3. Capabilities received from the server only hide or disable UI; they never enforce (ADR-0013). Components check `can('tasks.manage')`, never role names.
4. Accessibility: interactive elements are keyboard reachable, have accessible names, and have visible focus (S1-07 AC 2, NFR-904).

---

## 11. Rules That Can Be Automated

Introduced by S1-03 (app shell) unless stated otherwise. A rule marked "review" cannot be checked by a tool and is covered by the reviewer subagent and PR review.

| # | Rule | Check | Where it runs |
|---|---|---|---|
| A1 | Only `map-rendering` imports map libraries (section 5.1) | dependency-cruiser rule `map-libs-only-in-map-rendering`; plus ESLint `no-restricted-imports` for editor feedback | CI, lint |
| A2 | Feature imports go through the public index (2.3) | dependency-cruiser rule `no-deep-feature-imports` | CI |
| A3 | Allowed dependencies between features (2.1) | dependency-cruiser rules generated from one table in `.dependency-cruiser.cjs` | CI |
| A4 | No cycles | dependency-cruiser `no-circular` | CI |
| A5 | `shared` never imports `features` (2.6) | dependency-cruiser rule | CI |
| A6 | Only `live-feed` and `commands` use `fetch`, `XMLHttpRequest`, `WebSocket` (4.6) | ESLint `no-restricted-globals` with file overrides | lint |
| A7 | `incident-state` and other features never import `MockFeed` or `HubFeed` (3.2) | dependency-cruiser rule (only `main.tsx` and `live-feed` may) | CI |
| A8 | TypeScript strict, no `any`, no unused code | `tsc --noEmit` with strict flags; typescript-eslint `no-explicit-any` | type-check, lint |
| A9 | Named exports only, file naming (2.5) | ESLint `import/no-default-export`; `unicorn/filename-case` (kebab-case) | lint |
| A10 | Hooks rules, effects dependencies | `eslint-plugin-react-hooks` | lint |
| A11 | Accessibility basics (labels, roles, alt text) | `eslint-plugin-jsx-a11y` | lint |
| A12 | No display text in JSX: no string literals as children or in text props | ESLint `react/jsx-no-literals` (strings and attributes), with an allow-list for symbols | lint |
| A13 | Logical CSS properties only (6.6) | Stylelint with `stylelint-use-logical` (`always`), plus a rule banning `left`, `right`, `float`, `text-align: left/right` | lint |
| A14 | Color literals only in tokens; `z-index` only from tokens (7.1, 7.5) | Stylelint `declaration-property-value-disallowed-list` / `color-no-hex` outside `shared/styles` | lint |
| A15 | CSS Modules, no inline layout styles (7.3) | ESLint `react/forbid-dom-props: style` (allow-list for dynamic CSS variables) | lint |
| A16 | `dangerouslySetInnerHTML` forbidden (10.2) | ESLint `react/no-danger` | lint |
| A17 | `he` and `en` have the same keys; no unused or missing keys | script in `packages/i18n` comparing resources, and key extraction from source | CI |
| A18 | Every code in contract schemas and examples has a translation in every language (6.3, 6.4) | script in `packages/i18n` reading `contracts/` | CI |
| A19 | Contrast ratio of token pairs used for text is at least 4.5:1 (7.2) | script over the tokens file | CI |
| A20 | Fixtures validate against the contracts (3.4, 9.7) | `sar-validate-fixture` over fixture files | CI, test setup |
| A21 | Generated code is up to date | `generate:check` of `@sar/contracts` (done) and of the API client | CI |
| A22 | Layout in both directions | component tests with `renderWithLocale` (9.3) | test |
| A23 | Format | Prettier `format:check` (done) | CI |
| R1 | Animation never extrapolates, no per-frame React state (5.4, 8.1) | review; covered by the S1-08 acceptance tests | review, test |
| R2 | Critical alerts live in the DOM above the canvas (5.5) | review; component test asserts the overlay is not a descendant of the map container | review, test |
| R3 | Capabilities, not role names (10.3) | review | review |

---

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

Decisions that change contracts or module boundaries need their own ADR (ADR-0008 item 7). None of the choices above do. After approval, DD-2 in `docs/architecture.md` §14 points here.

---

## 13. Open Points

| # | Point | Resolution plan |
|---|---|---|
| C2C-OP-1 | Whether the `ui` slice (selection, camera target, layer visibility) stays inside `incident-state` or becomes its own feature once more screens exist | Revisit in Sprint 2 when incident management screens start. |
| C2C-OP-2 | The exact set of ESLint literal allow-list entries for symbols (A12) | Tuned while building S1-03. |
