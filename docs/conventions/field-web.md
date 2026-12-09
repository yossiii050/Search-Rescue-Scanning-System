# Field Web Conventions

| Field | Value |
|---|---|
| Document | docs/conventions/field-web.md |
| Version | v0.1 (S8-01) |
| Date | 2026-12-07 |
| Applies to | `apps/field-web` (interim web field client, foreground only) |
| Binding sources | ADR-0026, ADR-0011, ADR-0017, ADR-0008 and ADR-0009 (as applied to the C2), ADR-0012; `docs/design/field-web-direction.md`; architecture §7.3; `docs/backlog/sprint-08.md` §8 |

How to write code in `apps/field-web` and what the tools check. Rules that are the same as in the C2 are not repeated: [c2-web.md](c2-web.md) applies where this document says so.

## 1. Folders

```
apps/field-web/
  index.html, vite.config.ts, tsconfig.json, eslint.config.js, stylelint.config.js, knip.json, .dependency-cruiser.cjs
  public/            manifest.webmanifest, sw.js, icons/        (installability, section 5)
  fixtures/          field fixture and recorded tracks         (from S8-02)
  scripts/           contrast check, icon generator, PWA check
  src/
    main.tsx         composition root: i18n, router, service worker
    app/             routes, providers, language switch, service-worker registration (the screen table is in screens.ts)
    core/            device logic in plain TypeScript; index.ts is its public API, react.ts its hooks
      platform/      adapters for browser-only APIs (storage, clock, online, visibility, wake lock, location)
    features/        screens: features/<name>/index.ts is the public API of a feature
    ui/              primitives, icons (the only importer of the icon set by convention), tokens and global CSS
    map/             the only importer of maplibre-gl; renders view models it is given
    test/            test setup and helpers (not shipped)
```

## 2. Rules the tools check (S8-01 AC 2)

Every rule has a test that feeds it a deliberate violation and expects the failure (`src/test/architecture-rules.test.ts` for dependency-cruiser, `src/test/lint-rules.test.ts` for ESLint). `.dependency-cruiser.cjs` and `eslint.config.js` are the source of truth; this table is the summary.

| # | Rule | Check |
|---|---|---|
| F1 | **Core only through its public API.** Everything outside `src/core` (features, ui, map, app, `main.tsx`, tests) imports core through `core/index.ts` or `core/react.ts` only | dependency-cruiser `core-only-through-public-api` |
| F2 | **Only `src/map` imports `maplibre-gl`** (and `react-map-gl`, `deck.gl`, `pmtiles`), including type-only and dynamic imports | dependency-cruiser `maplibre-only-in-map`; ESLint `no-restricted-imports` |
| F3 | **The core has no React.** Only `core/react.ts` imports React; the core uses `zustand/vanilla`, never the React binding | dependency-cruiser `core-has-no-react`; ESLint `no-restricted-imports` |
| F4 | **The core has no DOM-only globals** (`window`, `document`, `navigator`, `localStorage`, `indexedDB`, `Notification`, `AudioContext`, timers of the page such as `requestAnimationFrame`, and the same names through `window` or `globalThis`). Browser APIs live in `src/core/platform/**` behind an interface; tests may stub globals. `fetch`, `setTimeout`, `crypto`, `structuredClone` also exist in Node and are allowed | ESLint `no-restricted-globals` and `no-restricted-properties` (off only for `src/core/platform/**` and tests) |
| F5 | **Layers.** `core` is a leaf (imports none of features, ui, map, app); `ui` and `map` do not import features or app; features do not import app; features import each other and are imported by the app only through `features/<name>/index.ts` | dependency-cruiser `core-is-a-leaf`, `ui-is-a-leaf`, `map-does-not-import-screens`, `features-do-not-import-app`, `no-deep-feature-imports*` |
| F6 | No import cycles; production code never imports `src/test` | dependency-cruiser |
| F7 | Named exports only, kebab-case file names, one component per file, barrels only in the public indexes (`core/index.ts`, `core/react.ts`, `features/*/index.ts`, `ui/index.ts`, `map/index.ts`) | ESLint |
| F8 | No display text in JSX or in `aria-label`, `title`, `placeholder`, `alt`; every text is a key of `packages/i18n` | ESLint `i18next/no-literal-string`; `packages/i18n` completeness check |
| F9 | Logical CSS properties only; no color literals outside `src/ui/styles/tokens.css`; `z-index` only from `--z-*` tokens | Stylelint (`src/test/stylelint-rules.test.ts`); ESLint for color literals in code |
| F10 | Contrast of every text token pair is at least 4.5:1 (NFR-904) | `npm run lint:contrast` over `src/ui/styles/contrast-pairs.json` |
| F11 | No unused files, exports, or dependencies | knip |
| F12 | The static files of installability are complete and the built app registers an activated service worker | `src/test/pwa-files.test.ts`; `npm run test:pwa` (WebKit, iPhone viewport 393 x 852) |
| F13 | **Location through the `LocationProvider` interface** (ADR-0011 §3, ADR-0026 rule 3). Only the composition roots (`core/default-core.ts`, `core/loopback-core.ts`), `core/location/` itself and tests import an implementation (`BrowserGeolocationProvider`, `ReplayLocationProvider`); type-only imports are free | dependency-cruiser `location-providers-only-in-composition-roots` |

Rules about the data inside the core (schemas, ordering, idempotency) come with S8-02 to S8-06 and are tested there.

## 3. Shared with and different from c2-web.md

| Topic | Field web |
|---|---|
| Stack and pinned versions (React, Vite, Vitest, ESLint 9, Stylelint, knip, dependency-cruiser, i18next, react-router, maplibre-gl, heebo, Tabler icons) | **Shared** with the C2: same versions, same lint and test setup (c2-web.md §1, §11) |
| Contracts, no hand-written clients (c2-web.md §1, ADR-0004) | **Shared.** The field app reaches the server through the `FieldGateway` port (ADR-0026 rule 5) |
| i18n: no text in code, he and en complete, backend codes translated by the client, direction follows the language, bidirectional text, interpolation (c2-web.md §6) | **Shared**, with two differences: the initial language is Hebrew (a stored choice in `localStorage` key `sar.field.language` wins), and the namespaces are `field-ui` (screens) and `field-codes` (backend codes: participation states, collection modes, downlink types, reason codes). `field-codes`, like `codes`, is looked up by value, so unused keys are allowed |
| Logical CSS, tokens only for colors and z-index, reduced motion (c2-web.md §6 rule 6, §7) | **Shared** |
| Design tokens | **Own file** `src/ui/styles/tokens.css`, copied from the C2 values and extended (`field-web-direction.md` §2). The C2 file is never imported (module boundary) |
| Map engine isolation (c2-web.md §5, ADR-0009) | **Same rule, different folder:** `src/map` instead of `features/map-rendering` |
| Feature folders with a public `index.ts`, no deep imports, no cross-feature cycles (c2-web.md §2) | **Shared** |
| State: store the core exposes with a subscription interface and thin hooks in `core/react.ts`; vanilla Zustand inside the core (c2-web.md §4 idea) | **Own.** The core is React-free (F3); screens read stores only through `core/react.ts` |
| Injected clock and no direct `Date.now`, `setTimeout` in feature code (c2-web.md §3 rule 3, §9 rule 4) | **Applies to the core and its tests** from S8-02 (clock adapter in `core/platform`); not lint-enforced in this app yet |
| Radix and Motion confined to `shared/ui` (c2-web.md §7) | **Not used.** Sheet, buttons, and chips are plain components in `src/ui` (field-web-direction §6, no decorative motion) |
| Server state (TanStack Query), `live-feed`, `incident-state`, commands | **Not used.** The core owns server access (ADR-0026 rule 5) |
| Language-neutral backend, capabilities not role names (AGENTS rule 7) | **Shared** |

## 4. Tests

- Vitest and Testing Library as in c2-web.md §9; component tests render both `he`/RTL and `en`/LTR (`src/test/render-app.tsx`); a text with no translation in the rendered language fails the test.
- Test files sit next to the code; shared helpers in `src/test/`; nothing in `src/test` is imported by production code (F6).
- The browser check (`npm run test:pwa`) builds the app, serves it with `vite preview`, and drives WebKit with the iPhone 15 profile at 393 x 852. It is a separate script, not part of `npm test`, because it starts a browser.

## 5. Installability (ADR-0026 rule 2)

- `public/manifest.webmanifest`: standalone, portrait, dark `theme_color` and `background_color`, PNG icons 192, 512, maskable 512, and the Apple touch icon (180). `index.html` carries the iPhone tags (`apple-mobile-web-app-capable`, status bar style, `viewport-fit=cover`, `theme-color`) and `lang` and `dir` on `<html>` (the language switch updates both at runtime, without reload).
- `public/sw.js`: network first with the cache as the offline fallback; caches named `sar-field-<app version>`, older ones deleted on activate; `skipWaiting` and `clients.claim`; answers `{ type: 'GET_VERSION' }` with `{ type: 'VERSION', version }`; never caches `/v1/`, `/auth/`, `/hubs/`. The build replaces the `__APP_VERSION__` token in the copy under `dist/`.
- `src/app/register-service-worker.ts`: production builds only; asks the active worker for its version and checks for an update when the version differs from the page or when the page returns to the foreground.
- The app version is `FIELD_APP_VERSION` when set, else `<package version>+<git short sha>` (Vite `define` `__APP_VERSION__`).
- The placeholder app mark is generated by `npm run generate:icons -w @sar/field-web` (WebKit screenshot of an inline SVG); the UI lane replaces the artwork and keeps the file names.
- Development: port 5174 (`strictPort`); `*.ts.net` and the names in `FIELD_ALLOWED_HOSTS` (comma separated) are accepted as hosts so Tailscale Serve can proxy to it (`deploy/compose/README.md`).

## 6. File ownership in Sprint 8 (summary of sprint-08.md §8)

| Path | Writer |
|---|---|
| `src/core/**`, `fixtures/**`, root config files of the app (`package.json`, `vite.config.ts`, `tsconfig.json`, lint configs, `knip.json`, `.dependency-cruiser.cjs`), `public/manifest.webmanifest`, `public/sw.js`, `packages/i18n/locales/*/field-codes.json`, `docs/conventions/field-web.md` | Claude Code |
| `src/app/**` | Claude Code until the gate (S8-01, S8-02), then the UI lane |
| `src/ui/**`, `src/map/**`, `src/features/**`, `e2e/**`, `public/icons/**`, `packages/i18n/locales/*/field-ui.json` | UI lane (Antigravity) |
| `tools/field-tracks/**`, `fixtures/tracks/**` | Codex |
| `docs/open-questions.md` | append only: Claude Code OQ-090 to OQ-099, UI lane OQ-100 to OQ-119, Codex OQ-120 to OQ-124 |

`packages/i18n` is the one shared package: the field namespaces are two new folders of resources, and its check script also reads the keys used in `apps/field-web/src`. A new dependency that the UI lane needs is added by Claude Code in `apps/field-web/package.json` (one writer of the lock file) or recorded as an open question.
