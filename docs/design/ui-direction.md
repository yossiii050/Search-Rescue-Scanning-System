# C2 UI Direction

| Field   | Value                                                                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Version | v1.0                                                                                                                                                                                                   |
| Date    | 2026-11-29                                                                                                                                                                                             |
| Decider | Yossi (Product Owner)                                                                                                                                                                                  |
| Related | vision §7, G-5, C-1; FR-308, FR-611, FR-701–FR-711, FR-817; NFR-106, NFR-107, NFR-904, NFR-1001; ADR-0008, ADR-0009, ADR-0017; `docs/conventions/c2-web.md` §5, §7, §8; `docs/backlog/sprint-06-ui.md` |

This document is the visual and interaction specification of the C2 web app. Every C2 task follows it. It changes no requirement: where it touches a requirement, the requirement wins and the conflict goes to `docs/open-questions.md`.

**Guiding principle (NFR-904 AC 2):** impressive, but never at the expense of clarity. An effect that hides an alert, a participant symbol, or coverage is a defect.

---

## 1. References

The Product Owner chose these public design concepts as references (2026-11-29). They are concepts on Dribbble, not products; we take ideas, not assets.

| Reference                               | What we take                                                                                                                                                                                                | What we do not take                                                                      |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| "Maestro" logistics dashboard           | Dark, nearly monochrome 3D city with dark extruded buildings; glowing cyan route line; small floating info card next to the selected unit                                                                   | The fleet/logistics content; the timeline strip at the bottom                            |
| "Drone Mission Control Dashboard"       | Screen structure: narrow icon rail, side panel with lists, alerts, and event log; semi-transparent floating bar over the top of the map; a second floating window (used later for video or extended detail) | Satellite imagery as the only base (free imagery is ~10 m, R-4); drone-specific controls |
| Military "Mission Center" phone concept | General feel: glass cards, large clear action buttons, calm blue palette. Kept for a future Team Leader tablet view (conops OS-07 variation, P3)                                                            | Combat semantics and iconography                                                         |

## 2. Look

### 2.1 Character

- Dark operational theme (FR-701 AC 3), deep blue-black ground, one accent color: cyan.
- "Glass" chrome: panels float over the full-screen map, slightly translucent with a soft blur of the map behind them, thin light border, no heavy shadows.
- Motion is smooth and calm: things slide and fade in, nothing bounces or flashes. Motion supports orientation, never carries information alone (conventions §7 rule 6).
- Light is reserved for meaning: what glows is what matters now (the selected searcher's track, live movement tails, the accent of the active control).

### 2.2 Color

Colors live only in `shared/styles/tokens.css` (conventions §7 rule 1). Existing map and status tokens stay; coverage keeps its colors and estimate marking (FR-610). New tokens:

| Token                | Value (start point, tuned in S6U-01) | Use                                                               |
| -------------------- | ------------------------------------ | ----------------------------------------------------------------- |
| `--glass-bg`         | `rgba(18, 26, 34, 0.86)`             | Panels, rail, card, dock                                          |
| `--glass-bg-strong`  | `rgba(18, 26, 34, 0.94)`             | Panels that hold long text (event log, forms)                     |
| `--glass-border`     | `rgba(163, 179, 195, 0.18)`          | 1 px border of every glass element                                |
| `--glass-blur`       | `12px`                               | Backdrop blur radius; `0` in the fallback (§2.3)                  |
| `--glow-accent`      | `#4cc2ff` (= `--color-accent`)       | Selected trail core, active rail item                             |
| `--glow-accent-halo` | `rgba(76, 194, 255, 0.28)`           | Wide soft line under the trail core; focus halo                   |
| `--map-building`     | `#1a2430`                            | Building sides                                                    |
| `--map-building-top` | `#223040`                            | Building roofs (lighter, gives the "lit from above" look)         |
| `--map-tail`         | `#4cc2ff`                            | Movement tails (alpha fades along the tail)                       |
| `--dim-unselected`   | `0.6`                                | Opacity of non-selected participant markers while one is selected |
| `--role-medic`       | `#ff6b6b`                            | Medic badge                                                       |
| `--role-armed`       | `#ffd166`                            | Armed badge                                                       |
| `--role-command`     | `#e8eef4`                            | Team Leader and Incident Commander badges                         |

Contrast: every text pair on glass is measured against the glass color laid over the darkest map color (`--map-hillshade-shadow`) and over the lightest (`--map-label`) and must reach 4.5:1 in both (NFR-904). Pairs are added to `contrast-pairs.json`. The glass opacity is raised until they pass; the values above are the minimum, not the target.

### 2.3 Glass performance fallback

`backdrop-filter` over a WebGL canvas costs GPU time. Rules:

1. Blur is applied only to the fixed chrome: rail, side panel, top bar, chat dock. Cards, menus, and tooltips use `--glass-bg-strong` without blur.
2. A single class on the app root (`data-glass="off"`) turns blur off and raises opacity to `--glass-bg-strong`. It is switched on automatically when `prefers-reduced-transparency: reduce` is set, and manually from the user menu.
3. The S6U-15 measurement decides the default: if NFR-106 fails with blur on, the default becomes off.

### 2.4 Type

- One family for Hebrew and English: **Heebo** (SIL Open Font License), self-hosted through `@fontsource/heebo` (no external font requests; prepares offline use, P3). Weights 400 and 500 only; 600 for the top-bar figures.
- Numbers that change live (time since update, coverage %, counts, battery) use tabular figures (`font-variant-numeric: tabular-nums`) so they do not jitter.
- Sizes: the existing `--font-size-1` to `--font-size-4`; no text below 12 px.

### 2.5 Icons

- DOM icons: **Tabler Icons** (MIT) through `@tabler/icons-react`, outline style, 1.5 px stroke, imported only inside `shared/ui` (wrapper `Icon`), like the other UI libraries (conventions §7 rule 7).
- A glyph that the set does not have (for example a pistol) is a project SVG in `shared/ui/icons/`, drawn on the same 24 px grid and stroke.
- Map icons stay in the `map-rendering` icon atlas (`icon-atlas.ts`); role badges are added to the atlas from the same SVG sources, so the list and the map show the same glyphs.

## 3. Screen Layout (incident screen)

The map fills the whole screen. Everything else floats over it.

```
┌────┬──────────────────────┬──────────────────────────────────────────────┐
│    │                      │ [EXERCISE banner, full width, unchanged FR-217]│
│ R  │   Side panel         ├──────────────────────────────────────────────┤
│ a  │   (active view)      │  Top bar (floating, glass):                   │
│ i  │                      │  incident · subject · elapsed · coverage % ·  │
│ l  │   e.g. Searchers:    │  active searchers · stream health · switcher │
│    │   list + filters     │                                    ┌────────┐│
│    │                      │                                    │ Chat   ││
│    │                      │           MAP (full screen)        │ dock   ││
│    │                      │                                    └────────┘│
│    │                      │        ● selected searcher                    │
│    │                      │          └─ floating card                     │
│    │                      │                                               │
│    │                      │                     [map controls] [legend]   │
└────┴──────────────────────┴──────────────────────────────────────────────┘
```

In Hebrew the whole layout mirrors (rail and side panel on the right, chat dock on the left), using logical properties only (conventions §6).

### 3.1 Icon rail

A narrow vertical bar (56 px) on the inline-start edge. Each item opens one view in the side panel; the active item glows with the accent. Clicking the active item again collapses the panel (the map gets the space).

| Order  | Item                                       | Opens                             | Existing components moved into it                                   |
| ------ | ------------------------------------------ | --------------------------------- | ------------------------------------------------------------------- |
| 1      | Overview                                   | Commander summary (FR-706)        | `CoverageSummary`, `IncidentDetailsPanel`, `IncidentLifecyclePanel` |
| 2      | Searchers                                  | Participant list with filters     | `ParticipantList`, `ParticipantDetails` (full details)              |
| 3      | Teams                                      | Teams                             | `TeamsPanel`                                                        |
| 4      | Tasks                                      | Tasks and queue                   | `TasksPanel` (with its queue, details, forms)                       |
| 5      | Subjects                                   | Missing persons                   | `SubjectsPanel`                                                     |
| 6      | Log                                        | Event log                         | `EventLogPanel`                                                     |
| 7      | Places                                     | Reference points and search area  | `ReferencePointsPanel`, `SearchAreaFocus`                           |
| 8      | Layers                                     | Layer toggles and legend (FR-702) | `LayerLegend`                                                       |
| bottom | Language, user menu, back to incident list | —                                 | `LanguageSwitch`, `UserMenu`, back link                             |

Rules:

- Each item has a tooltip and an accessible name from `packages/i18n`; the rail is a `tablist`-like toolbar operable with the keyboard (arrow keys move, Enter opens, Escape collapses the panel).
- An item is shown only when the user holds the capability its view needs (existing `RequireCapability`), never by role name (ADR-0013).
- A count badge on an item (for example the task queue size) is allowed when the number is already in the incident state.
- The active view is UI state (`shared/ui-state`), not persisted.

### 3.2 Side panel

- Width 360 px (min 320, max 440), glass, full height under the top bar.
- Slides in from the inline-start side (§5). Content scrolls inside the panel; the panel header holds the view title and a collapse button.
- Picking on the map (reference point, event-log location, task drawing) keeps the panel open and shows a clear "click on the map" hint in the panel header.

### 3.3 Top bar

Floating glass strip over the map, inset 12 px from the edges, height 48 px. From inline-start to inline-end:

1. Incident name and the `IncidentSwitcher`.
2. Subject: name of the first unresolved subject (and "+N" if more), only the fields the user may see (FR-1001); clicking opens the Subjects view.
3. Elapsed time since the incident opened.
4. Coverage % of the search area, with the estimate indication (FR-610).
5. Active searchers count (participants whose state counts as active in the incident state).
6. Stream health (`StreamHealthIndicator`).
7. A reserved slot for alerts and notifications (Sprint 7, FR-8xx); empty until then.

All figures come from the existing incident state selectors; the top bar adds no data source.

### 3.4 Floating participant card

Opens next to the selected participant on the map (offset so it never covers the marker), follows the marker as it moves, and flips side near the screen edge.

Content (compact, from the live state only): name, role badges (§4.3), state and overlay status, team, current task, time since last update, battery, accuracy. Actions: "Focus" and "Details" (opens the Searchers view with the full `ParticipantDetails`). Escape or clicking the map closes it and clears the selection.

### 3.5 Chat dock (reserved)

A glass window docked at the top of the inline-end side, under the top bar, 320 × 360 px, collapsible to a single 40 px header. Until team chat exists (FR-817, Early) it shows only an empty state ("Messaging will appear here"). The slot is part of the layout so that adding chat later changes no other component.

### 3.6 Map controls and legend

Zoom, rotate/reset north, tilt toggle, and "frame search area" as a small glass control group at the inline-end bottom corner. The compact legend of visible layers sits next to it; the full layer list is in the Layers view.

### 3.7 Other screens

Home, incident list, administration, and the authentication screens use the same tokens, type, glass cards, and page transitions (§5), without a map. They keep their structure.

## 4. Map

### 4.1 Default view

- The incident opens framing the whole search area, tilted (pitch 55–60°), like a view from a helicopter. Terrain is the 3D mesh with relief (already in place, exaggeration 1.4) plus hillshade.
- Every camera move keeps the current pitch and bearing unless the user changes them. "Focus" actions (FR-711) fly to their target and keep the tilt; they no longer reset to a top-down view.
- Camera framing leaves room for the floating chrome: padding equals the visible panel, rail, top bar, and dock, so a framed target is never under a panel.
- A "top-down" toggle in the map controls returns to pitch 0 for users who want a flat view; the choice lasts for the session.

### 4.2 Buildings

- 3D extruded buildings from the OpenMapTiles `building` layer of the existing base map source (height from `render_height`, base from `render_min_height`), dark colors `--map-building` and `--map-building-top`, opacity 0.85.
- Visible from zoom 14 (neighborhood level) and fading in between zoom 14 and 15. At the default search-area view they are not drawn.
- Buildings never hide operational symbols: participant markers, the selected trail, tasks, reference points, and coverage are drawn above buildings and are never depth-occluded by them (NFR-904).
- Where OSM has no height, the building gets the default height of the tile schema; this is accepted (known data limitation).

### 4.3 Participant symbols and role badges

- The marker keeps the existing state encoding (comm status, simulated, accuracy; FR-703 AC 3, FR-308 AC 3).
- Role badges are small glyphs beside the marker (on the map) and beside the name (list, card, details):

| Role               | Source in the data                                                                                                      | Glyph       | Color token      |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------- | ---------------- |
| Medic              | qualification `medical`                                                                                                 | Ambulance   | `--role-medic`   |
| Armed              | qualification `firearm-licence`                                                                                         | Pistol      | `--role-armed`   |
| Team Leader        | the participant is `leaderParticipationId` of a team in the incident state                                              | Single star | `--role-command` |
| Incident Commander | not available: the live contract (ICD-002 `ParticipantSummary`) does not link a participant to the incident's commander | Double star | `--role-command` |

- The Incident Commander badge is designed now (glyph, token, i18n) but not shown until the data exists; recorded as OQ-042 (contract change needed, planning decision).
- A participant can hold several roles: the list shows all badges; the map shows at most two badges in the order Incident Commander, Team Leader, Medic, Armed, and a small "+" when there are more.
- Badges use what the C2 already receives; a qualification the user may not see (FR-1003) is not in the data and gets no badge. Unknown qualification codes get no badge (open catalog).
- Each badge has a translated tooltip and accessible name; color is never the only cue (each role has its own glyph).

### 4.4 Selection

When a participant is selected (map or list):

1. The camera flies to the participant (keeping the tilt).
2. The participant's track glows: a thin bright core line (`--glow-accent`) over a wider soft line (`--glow-accent-halo`), drawn on the terrain, from the incident start to the current position. Only reports that the track marks as used or low-accuracy are part of the line; excluded reports are not drawn here (they stay in the raw-track view, FR-611).
3. Other participant markers fade to `--dim-unselected`. Markers in No comms or Lost contact are never dimmed. Coverage, tasks, and alerts are never dimmed.
4. The floating card opens (§3.4); the list row is highlighted and scrolled into view.

Deselecting (Escape, map click, card close) reverses all four with the same motion.

### 4.5 Movement tails

Every participant shows a short fading tail of its recent movement (default: the last 2 minutes, at most 60 points), so the direction of walking is visible at a glance. The tail is built in the client from the positions it already receives; it is a separate toggleable layer with a legend entry (FR-702 AC 1–2) and is on by default.

### 4.6 Layer order (bottom to top)

Base map and hillshade → buildings → coverage and gaps → task areas → search area → raw tracks (when on) → movement tails → selected trail → reference points → participant markers and badges → selection ring. The order is defined once in `map-layers` (conventions §5 rule 6).

## 5. Motion

All durations and easings are tokens; every animation is off under `prefers-reduced-motion` (it jumps to the end state).

| Token               | Value                            | Used for                                                     |
| ------------------- | -------------------------------- | ------------------------------------------------------------ |
| `--duration-fast`   | 150 ms (existing)                | Hover, press, tooltip                                        |
| `--duration-base`   | 220 ms                           | Panel slide, card appear, rail highlight, list row highlight |
| `--duration-slow`   | 360 ms                           | Page transitions, chat dock expand                           |
| `--duration-camera` | 1200 ms                          | Camera fly-to (focus, selection, framing)                    |
| `--ease-out`        | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Everything entering                                          |
| `--ease-in-out`     | `cubic-bezier(0.4, 0, 0.2, 1)`   | Camera, things leaving                                       |

Behaviors:

| Element                       | Enter                                                                                   | Leave     |
| ----------------------------- | --------------------------------------------------------------------------------------- | --------- |
| Side panel                    | Slides from the inline-start edge, 16 px travel plus fade, `--duration-base`            | Reverse   |
| Switching views               | Old view fades out while the new one fades in with 8 px travel; panel frame stays still | —         |
| Floating card                 | Fades and scales from 0.96, `--duration-base`                                           | Fade      |
| Selected trail                | Draws along its length in 600 ms                                                        | Fades out |
| Dimming others                | Opacity transition `--duration-base`                                                    | Reverse   |
| Camera                        | Fly-to with `--duration-camera`; interrupted cleanly by user input                      | —         |
| Page change (non-map screens) | Fade with 8 px travel, `--duration-slow`                                                | Fade      |
| Chat dock                     | Height expand, `--duration-slow`                                                        | Collapse  |

Map animations (camera, trail, tails, dimming) live inside `map-rendering` (conventions §5 rule 4, §8 rule 1); DOM animations use Motion through `shared/ui` (conventions §7 rule 7). Critical alerts (Sprint 7) are mounted outside all animated containers and never wait for an animation (NFR-107).

## 6. Accessibility and Language

- Keyboard: rail, panel, card, map controls, and dock are reachable in a sensible tab order; focus is visible (`--color-focus`); Escape closes the topmost floating element.
- All text from `packages/i18n` in Hebrew and English (ADR-0017); layout mirrors with `dir` (conventions §6).
- Contrast per §2.2; reduced motion per §5; reduced transparency per §2.3.

## 7. Out of Scope

- Satellite base map (R-4); a style switch can be added later as a new base-map source without layout changes.
- Photorealistic 3D city models (paid or licence-restricted).
- Team chat content (FR-817), alerts content (Sprint 7), video windows.
- Mobile app styling (Sprints 8–9) and a Team Leader tablet view (P3).
