# Field Web S8-27 Design Review, E2E, Accessibility, and Lighthouse Report

| Field | Value |
|---|---|
| Document | `docs/research/2026-12-field-web-s8-27-report.md` |
| Date | 2026-12-09 |
| Tasks | S8-27 (`docs/backlog/sprint-08.md`), completed in S9-05 (`docs/backlog/sprint-09.md` §4.1) |
| App | `apps/field-web` (ADR-0026 interim web field client) |
| References | `docs/design/field-web-direction.md`, `docs/conventions/field-web.md`, NFR-903, NFR-904, NFR-905, NFR-1001, OQ-095, OQ-096, OQ-101, OQ-103, OQ-181 |

## 1. Summary

This report records the design review, accessibility scans, touch-target audit, PWA verification, Lighthouse mobile scores, and screenshots for `apps/field-web` (S8-27, closed by S9-05).

## 2. Design Review Against `field-web-direction.md` (Including §8 Craft Bar)

| Craft bar / spec area | Status | Notes |
|---|---|---|
| One grid & corner family (§8.1) | Pass | 4 px spacing tokens (`--space-1`..`--space-12`), chamfered panel/button/control geometry (baseline B, OQ-096) |
| No generic AI look (§8.2) | Pass | Graphite ground, single lime accent (`--color-accent`), opaque cards/dialogs, no decorative blobs or placeholder copy |
| Real copy in Hebrew & English (§8.3) | Pass | All UI text in `packages/i18n/locales/{he,en}/field-ui.json`; backend codes in `field-codes.json`; RTL & LTR via logical CSS properties |
| Hierarchy & status semantics (§1, §8.4) | Pass | At most one primary action per screen; status colors always paired with an icon and text |
| Own identity (§8.5) | Pass | Geometric lifebuoy mark (`LifebuoyMark`, OQ-090) used on icons, splash/manifest, and sign-in |
| Native iPhone feel (§8.6) | Pass | Safe-area insets (`env(safe-area-inset-*)`), `viewport-fit=cover`, standalone manifest, no tap text selection on SOS hold |
| Details (§8.7) | Pass | Tabular numerals (`figNum`), consistent Tabler icons via `Icon` wrapper, pressed states |
| EXERCISE marking (OQ-095) | Interim | Gated off via `FIELD_FLAGS.showExerciseMarking` pending Product Owner confirmation |

### Review Fixes Applied (S8-27 & S9-05)

- **S8-27 (PR #344):** Stylelint cleanup in checklist and SOS styles; permanent re-center button above SOS; SOS and finding buttons anchored above real bottom-sheet height; vendored `mapbox-gl-rtl-text.js` restored from Prettier reformatting and added to `.prettierignore`.
- **S9-05 (`sprint-09/antigravity/s9-05`):**
  - Added `min-block-size: var(--touch-min)` to `.strip` (`SosStrip` in `apps/field-web/src/features/critical-actions/critical-actions.module.css`) so the active SOS banner button meets the 48 px touch-target minimum (NFR-905).
  - Added dedicated Vitest + Testing Library unit test files for the remaining 7 UI primitives (`Button`, `StatusChip`, `Card`, `Checkbox`, `Checklist`, `Toast`, `Spinner`) and a `/__gallery` RTL/LTR smoke test (`apps/field-web/src/app/dev/gallery.test.tsx`).
  - Added automated Playwright WebKit bounding-box touch-target assertions (`apps/field-web/e2e/touch-targets.spec.ts`) covering all field screens (including active SOS strip) and the primitive gallery.
  - Recorded the full upstream licence header, copyright notices, source URL, and version (`0.3.0`, BSD-2-Clause + Unicode/ICU) of vendored `mapbox-gl-rtl-text.js` in `apps/field-web/src/map/vendor/README.md`.
  - Captured Hebrew (RTL) and English (LTR) gallery screenshots at 393×852 (`deviceScaleFactor: 2`, WebKit) under `docs/design/screenshots/s9/`.

## 3. Lighthouse Mobile Audit (Built Preview)

Run against the production build (`npm run build -w @sar/field-web`) served with `vite preview --port 4174 --host 127.0.0.1` (`http://127.0.0.1:4174/`, resolving to `/sign-in`):

- **Tool:** `npx lighthouse` v13.7.0
- **Profile:** `--form-factor=mobile`, headless Chrome

| Category | Score | Key metrics / notes |
|---|---:|---|
| Performance | **83** | FCP 0.9 s (100), Speed Index 0.9 s (100), CLS 0 (100), TBT 160 ms (93), TTI 4.8 s (79), LCP 4.3 s (41) |
| Accessibility | **100** | Zero accessibility issues |
| Best Practices | **100** | Zero console/security/deprecation issues |
| SEO | **82** | Missing `<meta name="description">` and SPA `robots.txt` (non-blocking for an authenticated field client) |

**Performance note:** LCP (4.3 s) and "Reduce unused JavaScript" (est. 338 KiB) come from bundling `maplibre-gl` into the single entry chunk (`dist/assets/index-*.js`, 1,886 kB / 525 kB gzip). Lazy-loading `src/map` on `/field` would reduce initial parse time on sign-in and is left for a future optimization task.

**PWA note:** Lighthouse 12+ removed the standalone legacy `pwa` category score. PWA installability, manifest completeness, service worker registration/versioning, and offline caching are verified directly by `npm run test:pwa -w @sar/field-web` below.

## 4. PWA Installability & Offline Check (`npm run test:pwa`)

Verified on WebKit (iPhone 15 profile, 393×852) against `vite preview`:

- `ok` page is Hebrew, right to left, with the iPhone install tags
- `ok` the manifest is served and complete (`display: standalone`, `orientation: portrait`, 180/192/512/maskable-512 PNG icons)
- `ok` a service worker is registered and activated (`/sw.js`)
- `ok` the worker reports the app version and names its cache by it (`sar-field-<version>`)
- `ok` a cold start offline right after the first visit works (install precache serves hashed JS/CSS)
- `ok` the app is served again from the cache while offline

## 5. Accessibility & Contrast Audits

- **Contrast (`npm run lint:contrast -w @sar/field-web`, NFR-904):** Passed — all 40 text/background token pairs meet >= 4.5:1.
- **axe-core WCAG 2.0 A / AA (`apps/field-web/e2e/screenshots.spec.ts`):** All 22 screen captures (11 states × Hebrew RTL & English LTR) reported zero violations. Full log: [axe-report.txt](../design/screenshots/s8/axe-report.txt).

## 6. Touch-Target Audit (NFR-905, >= 48×48 px)

- **Spec:** `apps/field-web/e2e/touch-targets.spec.ts` (Playwright WebKit, 393×852 viewport).
- **Coverage:**
  - Field screens audited in Hebrew (RTL): Sign-in, Incidents, Join (data notice), Readiness (initial & ready), Waiting, Field (collapsed, expanded, and with active SOS strip), Critical actions panel, Critical message takeover, Disconnected, and Checked out. (An independent review probe also verified English LTR field-screen controls measure >= 48 px.)
  - Primitive gallery (`/__gallery`) audited in both Hebrew (RTL) and English (LTR).
- **Measurement notes & known exceptions:**
  - Native checkboxes and radios wrapped in a `<label>` are measured via their enclosing `<label>` (the activating touch target).
  - **Known exception (third-party attribution):** MapLibre's internal `.maplibregl-ctrl-attrib` widget contains inline attribution links (`© OpenMapTiles`, `OpenStreetMap contributors`, `OpenFreeMap`, `Mapterhorn`, 17–37 px height). These are required third-party map credits, not operational controls (WCAG 2.5.8 inline exception), and are excluded from the app-control assertion.
- **Result:** Zero violations across all audited screens after adding `min-block-size: var(--touch-min)` to `SosStrip`.

## 7. E2E & Primitive Test Suite

- **Primitive unit tests (`apps/field-web/src/ui/*.test.tsx`):** Dedicated test files for `BottomSheet`, `Button`, `Card`, `Checkbox`, `Checklist`, `ExerciseBanner`, `FullScreenMessage`, `HoldToConfirm`, `Spinner`, `StatusChip`, and `Toast`.
- **Gallery smoke test (`apps/field-web/src/app/dev/gallery.test.tsx`):** Renders `/__gallery` in both `he` (`dir="rtl"`) and `en` (`dir="ltr"`) and exercises bottom sheet and critical takeover overlays.
- **Playwright WebKit E2E (`apps/field-web/e2e/`):**
  - `field-flow.spec.ts`: Demo steps 3–13 (Hebrew RTL) + LTR English mirror (11/11 passed).
  - `touch-targets.spec.ts`: 48×48 px bounding-box assertions across field screens and gallery (3/3 passed).
  - `gallery-screenshots.spec.ts`: RTL & LTR gallery capture at 393×852 @2x (2/2 passed).

## 8. Screenshots

- **Field screens (S8-27, 393×852, Hebrew & English):** `docs/design/screenshots/s8/01-sign-in.{he,en}.png` through `10-checked-out.{he,en}.png` (22 screenshots).
- **Primitive gallery (S9-05, 393×852, WebKit, `deviceScaleFactor: 2`):**
  - Hebrew (RTL): `docs/design/screenshots/s9/gallery.he.png` (786×5118 px)
  - English (LTR): `docs/design/screenshots/s9/gallery.en.png` (786×5150 px)
