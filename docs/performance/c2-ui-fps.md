# C2 UI Performance and Design Review (S6U-15, NFR-106, NFR-904)

| Field | Value |
| --- | --- |
| Task | S6U-15 (#275) |
| Requirement | NFR-106: at least 30 FPS (target 60) on the reference C2 workstation, glass on and off; NFR-904: contrast audit |
| Decision rule | [ui-direction.md](../design/ui-direction.md) §2.3 rule 3: if glass on fails NFR-106 on the reference workstation, the default becomes off |
| Status | **Measurement on the reference workstation is not done.** Container results below are not valid for NFR-106. The glass default is **not changed** (see §2, OQ-205). |

## 1. Measurement

Method: [c2-rendering.md](c2-rendering.md) §2 (`apps/c2-web/scripts/measure-fps.ts`), with two options added in this task: `--glass on|off` (the user menu switch, `data-glass` on the app root) and `--panel` (Searchers view open, first participant selected: card, dimming, trail). Scenarios: `live-idle`, `pan`, `zoom`, `rotate-tilt`, 10 s each after 8 s warm-up, viewport 1920×1080, device pixel ratio 1.

| Item | Asked (S6U-15) | This run |
| --- | --- | --- |
| Machine | reference workstation (architecture §1.4) | **cloud container, 4 CPU cores, no GPU**: WebGL on SwiftShader (`--software-gl`), Chromium headless |
| Participants | 50 | 50 (`sar-fixture-gen --count 50 --seed s1-12`) |
| Layers | all | Sprint 6 layers, buildings and terrain in view (tilted default view), tails on, selected trail on, panel open |
| Glass | on and off | on and off, two runs (`c2-ui-fps-container-glass-on.json`, `c2-ui-fps-container-glass-off.json`) |

## 2. Results (container, not for NFR-106)

| Scenario | Glass on: avg FPS | 1 % low | p95 frame (ms) | Glass off: avg FPS | 1 % low | p95 frame (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `live-idle` | 12.9 | 5.0 | 183.3 | 14.5 | 5.5 | 183.3 |
| `pan` | 11.3 | 4.0 | 216.7 | 12.6 | 3.8 | 216.6 |
| `zoom` | 5.5 | 2.1 | 450.0 | 5.7 | 1.9 | 433.3 |
| `rotate-tilt` | 6.6 | 2.6 | 350.0 | 6.6 | 2.6 | 350.1 |

Every scenario is below 30 FPS in both runs, which is the fact this container measures: the software renderer, not the scene, is the bottleneck (script time per frame is 40 to 125 ms here, against 5 to 7 ms on the reference workstation in [c2-rendering.md](c2-rendering.md) §4). The difference between glass on and off is within the noise of this environment, so it says nothing about the glass cost on a GPU.

For reference, the Sprint 1 reference-workstation run in [c2-rendering.md](c2-rendering.md) §4 measured 115 to 143 FPS average with fewer layers.

## 3. Decision

- NFR-106 cannot be decided from this container. **The glass default stays on** until the reference workstation run is done.
- Required next step (Product Owner, on the reference workstation, Chrome, not `--software-gl`):

```bash
cd apps/c2-web
node scripts/measure-fps.ts --headed --channel chrome --panel --glass on  --out ../../docs/performance/c2-ui-fps-reference-glass-on.json
node scripts/measure-fps.ts --headed --channel chrome --panel --glass off --out ../../docs/performance/c2-ui-fps-reference-glass-off.json
```

- Decision rule after that run: if glass on is below 30 FPS average in any scenario, set the default to off in the same PR (design §2.3 rule 3), and update this section.

## 4. Contrast audit (NFR-904, AC 1)

As of 2026-12-03. Pairs added later (S7-21) are checked by `lint:contrast` but are not listed here.

Source: `apps/c2-web/src/shared/styles/contrast-pairs.json` and `tokens.css`; checked by `npm run lint:contrast -w @sar/c2-web` (passes: every pair at least 4.5:1). Ratios from the same formula (WCAG 2.x). Glass pairs are measured over the darkest and the lightest map color (`--map-hillshade-shadow`, `--map-label`).

| Text | Background | Ratio |
| --- | --- | ---: |
| `--color-text` on `--color-bg` | | 16.23 |
| `--color-text` on `--color-surface` | | 15.02 |
| `--color-text` on `--color-surface-raised` | | 13.42 |
| `--color-text-muted` on `--color-bg` | | 8.85 |
| `--color-text-muted` on `--color-surface` | | 8.18 |
| `--color-text-muted` on `--color-surface-raised` | | 7.31 |
| `--color-accent` on `--color-bg` | | 9.46 |
| `--color-accent` on `--color-surface` | | 8.75 |
| `--color-accent` on `--color-surface-raised` | | 7.82 |
| `--color-warning-text` on `--color-warning-bg` | | 10.16 |
| `--color-danger-text` on `--color-danger-bg` | | 5.91 |
| `--color-text` on `--glass-bg` | over map shadow / over map label | 15.29 / 11.64 |
| `--color-text-muted` on `--glass-bg` | over map shadow / over map label | 8.33 / 6.34 |
| `--color-accent` on `--glass-bg` | over map shadow / over map label | 8.91 / 6.78 |
| `--role-medic` on `--glass-bg` | over map shadow / over map label | 6.44 / 4.90 |
| `--role-armed` on `--glass-bg` | over map shadow / over map label | 12.39 / 9.43 |
| `--role-command` on `--glass-bg` | over map shadow / over map label | 15.29 / 11.64 |
| `--color-text` on `--glass-bg-strong` | over map shadow / over map label | 15.16 / 13.08 |
| `--color-text-muted` on `--glass-bg-strong` | over map shadow / over map label | 8.27 / 7.13 |
| `--color-accent` on `--glass-bg-strong` | over map shadow / over map label | 8.83 / 7.62 |
| `--role-medic` on `--glass-bg-strong` | over map shadow / over map label | 6.39 / 5.51 |
| `--role-armed` on `--glass-bg-strong` | over map shadow / over map label | 12.29 / 10.60 |
| `--role-command` on `--glass-bg-strong` | over map shadow / over map label | 15.16 / 13.08 |
| `--glow-accent` on `--glass-bg` | over map shadow / over map label | 8.91 / 6.78 |
| `--glow-accent` on `--glass-bg-strong` | over map shadow / over map label | 8.83 / 7.62 |

Lowest ratio: `--role-medic` over the light map label with glass on (4.90:1), still above 4.5:1.
Not covered by the audit: the Keycloak login theme's own pairs are checked by `tools/keycloak-check` (14/14 pass), and non-text graphics (map markers) are outside WCAG text rules.

## 5. Design-review checklist (design §1 to §6)

Screenshots (2× scale, 1440×900): [`docs/design/screenshots/s6u-15/`](../design/screenshots/s6u-15/): `incident-map-en.png`, `incident-map-he.png`, `incident-selected-en.png`, `incident-selected-he.png`, `home-en.png`.

| Design section | Item | Evidence | Status |
| --- | --- | --- | --- |
| §1 References / character | Dark glass, one accent, restrained motion | screenshots | Product Owner check |
| §2.2 Color | Tokens only; contrast audit | §4 | Pass (automated) |
| §2.3 Glass | Blur on chrome only; switch; default by measurement | §2 and §3 | **Open** (default pending reference run) |
| §2.4 Type / §2.5 Icons | Font and icon set in use | S6U-01 tests | Pass (merged work) |
| §3.1 Icon rail | Eight views (as of 2026-12-03; later views are not covered) and bottom group, mirrored in he | e2e `c2-views`, `c2-layout` 12/12 | Pass (automated) |
| §3.2 Side panel | One panel, collapse on active item and Escape | e2e `c2-views` | Pass (automated) |
| §3.3 Top bar | Subject, elapsed, coverage, searchers, status, drone teaser | screenshots; S6U-04 tests | Screenshot taken; Product Owner check |
| §3.4 Floating card | Next to the marker, never covers it, follows | S6U-08 unit tests (card placement); screenshot | Pass (automated); screenshot taken |
| §3.5 Chat dock | Reserved, empty state | screenshots | Screenshot taken; Product Owner check |
| §3.6 Map controls and legend | Glass controls | screenshots | Screenshot taken; Product Owner check |
| §3.7 Other screens | Home and incident list on tokens; route fade | S6U-13 tests | Pass (automated, S6U-13 tests) |
| §3.8 Drone view teaser | Opens and closes; labelled "Soon" | S6U-16 tests | Pass (automated) |
| §4 Map | Tilted default, buildings, dimming, trail, tails | S6U-05, 06, 08, 09, 10 unit tests | Product Owner check of the look |
| §5 Motion | Durations as tokens; reduced motion removes animation | `layout-css.test.ts`, `prefers-reduced-motion` rules | Pass (automated) |
| §6 Accessibility and language | Keyboard, focus, RTL mirror, Hebrew and English texts | e2e `c2-views` (he switch); `renderWithLocale` tests | Pass (automated); screen-reader check not done |
| §7 Out of scope | No new features | — | Pass |

Nothing in this checklist has been checked on the reference workstation.
