# Sprint 6-UI (side sprint): C2 Look and Feel

| Field   | Value                                                                                                                                                                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version | v1.0 (approved; issues #261–#275)                                                                                                                                                                                                     |
| Date    | 2026-11-29                                                                                                                                                                                                                            |
| Related | `docs/design/ui-direction.md` (the specification of this sprint), `docs/conventions/c2-web.md`, `docs/backlog/sprint-06.md`; ADR-0008, ADR-0009, ADR-0017; FR-308, FR-611, FR-701–FR-711, FR-817; NFR-106, NFR-107, NFR-904, NFR-1001 |

## 1. Sprint Goal

The C2 looks and moves like a modern mission-control product, on top of what Sprints 1–6 built, with no change to contracts or backend. The map fills the screen and stays tilted in 3D, with dark 3D buildings when zoomed in; the panels move into a glass side panel opened from an icon rail; a floating top bar shows the incident at a glance; selecting a searcher flies the camera to them, lights up their track, and opens a floating card; every searcher shows role badges and a short movement tail; a place for team chat is reserved.

This is a **side sprint**: it replaces the next planned sprint once and does not renumber the roadmap. Sprint 7 (alerts) follows it.

## 2. Status at Planning (2026-11-29)

- `main` at `485aad3` (PR #253, Sprint 6 integration). S6-25 to S6-28 (PRs #254–#257) are merged into `integration/sprint-06` after that PR, so **`main` does not yet contain the tasks feature, the event-log formatting, or the C2 end-to-end specs.** S6U-00 starts only after `integration/sprint-06` is merged into `main` again.
- Current C2 layout: map and one long scrolling column of about 13 panels side by side (`features/app-shell/incident-screen.tsx`).
- Already in place: 3D terrain mesh (exaggeration 1.4) and hillshade, initial pitch 60°. The focus actions reset the pitch to 0 (`map-rendering/model/camera-focus.ts`), which flattens the view after any focus.
- Not yet in place: 3D buildings, `shared/ui` primitives, the Radix and Motion libraries chosen in DD-2 (conventions §12), an icon set, a self-hosted font.
- GitHub Actions billing: as in Sprint 6 (D11), local checks replace CI until it is restored.
- Open questions: OQ-042 (Incident Commander badge, new). OQ-036 to OQ-041 stay interim from Sprint 6.

## 3. Planning Decisions

| #           | Decision                             | Decision taken                                                                                                                                                                                                                   | Why                                                                 |
| ----------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| U1 (**PO**) | Replace the next sprint with UI work | Side sprint "6-UI", file `sprint-06-ui.md`, task IDs `S6U-nn`; roadmap numbers unchanged                                                                                                                                         | Product Owner, 2026-11-29                                           |
| U2 (**PO**) | Visual direction                     | `docs/design/ui-direction.md` v1.0 (references: Maestro map style, Drone Mission Control layout)                                                                                                                                 | Product Owner, 2026-11-29                                           |
| U3 (**PO**) | Role badges                          | Medic = ambulance, armed = pistol, Team Leader = star, Incident Commander = double star (not shown until OQ-042)                                                                                                                 | Product Owner, 2026-11-29                                           |
| U4 (**PO**) | Glass and motion                     | Both: translucent blurred chrome and smooth transitions, with fallbacks (design §2.3, §5)                                                                                                                                        | Product Owner, 2026-11-29                                           |
| U5          | Libraries                            | Adopt the DD-2 choices not installed yet: Radix UI primitives and Motion, only inside `shared/ui`; add Tabler Icons (MIT) and Heebo (OFL, `@fontsource`). No ADR: within DD-2 and conventions §7, licences consistent with CON-2 | DD-2 already approved these; icons and font are presentation assets |
| U6          | No contract or backend change        | Every new figure and badge is derived from the existing incident state; movement tails are built client-side                                                                                                                     | Keeps the sprint inside the C2 lane                                 |
| U7          | Execution                            | One lane, Claude Code, overnight rules of §7 (copied from sprint-06 §8.1)                                                                                                                                                        | All tasks are C2 tasks in shared files; one agent avoids conflicts  |

## 4. Demo Script

1. Open an exercise incident (Sprint 6 demo scenario, simulated searchers running). The map fills the screen, tilted, framing the search area; the EXERCISE banner is shown; the top bar shows subject, elapsed time, coverage %, active searchers.
2. Click "Searchers" in the rail: the side panel slides in. Role badges appear next to names (a medic, an armed searcher, a Team Leader).
3. Click a searcher on the map: the camera flies to them and keeps the tilt; their track draws in glowing cyan; others dim; the floating card opens and follows the moving searcher. Press Escape: everything returns.
4. Zoom into a built-up area: dark 3D buildings fade in; markers and tracks stay visible above them.
5. Open Tasks, Teams, Log, Places, Layers in turn: views cross-fade inside the same panel; collapse the panel by clicking the active rail item.
6. Show movement tails on all searchers; turn the tails layer off and on in Layers.
7. Expand and collapse the chat dock (empty state).
8. Switch to Hebrew: everything mirrors without reload.
9. Turn on reduced motion in the OS: transitions become instant. Turn glass off in the user menu.
10. Show the performance report (FPS with everything on) and the contrast audit.

## 5. Out of Scope

Contract and backend changes; alerts content (Sprint 7); chat content (FR-817); satellite base map; photorealistic buildings; mobile app; a Team Leader tablet view; showing the Incident Commander badge (OQ-042).

## 6. Tasks

Every task: read `docs/design/ui-direction.md` (the section named in the task) and `docs/conventions/c2-web.md` first. Tests are part of the Definition of Done (conventions §9). Every user-visible string goes to `packages/i18n` in Hebrew and English. Every layout is checked in both `he`/RTL and `en`/LTR (`renderWithLocale`). Nothing may hide alerts, participant symbols, or coverage (NFR-904).

**S6U-00 (done in the integration PR): Sprint setup.** Owner: repository.
The planning deliverables (`docs/design/ui-direction.md`, this file, the `epics.md` roadmap row, the `docs/README.md` index row for `design/`, the conventions update, OQ-042) reach `main` through the planning PR into `integration/sprint-06` and the integration PR `integration/sprint-06` → `main`, both merged by the Product Owner. Then: create branch `integration/sprint-06-ui` from `main`; set this file's version to v1.0; point the `AGENTS.md` "Current work" line to this file and make the "overnight run" paragraph refer to §7 of this file; open one GitHub issue per task S6U-01 to S6U-15 with its description, AC, and dependencies; open the integration PR `integration/sprint-06-ui` → `main` as a draft.

- AC: 1. `main` contains `features/tasks` and `docs/design/ui-direction.md` before the branch is created. 2. 15 issues exist and their numbers are filled in this file's §6 headings. 3. The draft integration PR exists.
- Dependencies: Product Owner merge of `integration/sprint-06`.

**S6U-01 (#261): Design tokens, font, and icons.** Owner: `shared/styles`, `shared/ui`. Design §2.2–§2.5, §5.
Add the tokens of design §2.2 and the motion tokens of §5 to `tokens.css`; add the glass fallback (`data-glass="off"`, `prefers-reduced-transparency`); self-host Heebo 400/500/600 through `@fontsource/heebo` and set `--font-sans`; add `@tabler/icons-react` and the `Icon` wrapper in `shared/ui` with a typed name list; add project SVGs for missing glyphs (pistol, double star) in `shared/ui/icons/`; extend the architecture checks so that `@tabler/icons-react` is imported only in `shared/ui`.

- AC: 1. Every new text pair is in `contrast-pairs.json` and passes 4.5:1 over both the darkest and lightest map colors (design §2.2); the contrast test fails if a pair drops below. 2. `data-glass="off"` removes blur and raises opacity (component test reads computed class/variables). 3. No request to an external font host at runtime (build output contains the font files). 4. An architecture test fails if a feature imports `@tabler/icons-react`. 5. Licences of the new packages are recorded in the conventions §12 table.
- Dependencies: S6U-00.

**S6U-02 (#262): UI primitives with Radix and Motion.** Owner: `shared/ui`. Design §2, §5, §6.
Add Radix primitives and Motion, used only inside `shared/ui` (conventions §7 rule 7). Provide wrappers: `GlassPanel` (strong and normal variants), `IconButton` (with tooltip and accessible name), `Tooltip`, `Badge` and `CountBadge`, `Card`, `SlideIn` (enter/leave from the inline-start or inline-end side), `CrossFade` (view switching), `Dialog` and `Popover` wrappers, `Toolbar` (roving focus). Put `MotionConfig reducedMotion="user"` in `app-shell`. Durations and easings come from the tokens.

- AC: 1. Each primitive has a component test (role, accessible name, keyboard behavior, RTL and LTR). 2. With reduced motion, `SlideIn` and `CrossFade` render the end state without animation (test with a mocked media query). 3. Architecture test: Radix and Motion are imported only in `shared/ui`. 4. Existing dialogs (`confirmation-dialog`, `new-incident-dialog`, `close-incident-dialog`) use the `Dialog` wrapper, with their existing tests still passing.
- Dependencies: S6U-01.

**S6U-03 (#263): Incident screen layout: full-screen map, icon rail, side panel.** Owner: `app-shell`, `shared/ui-state`. Design §3, §3.1, §3.2, §3.6.
Rebuild `IncidentScreen`: the map fills the screen; the rail on the inline-start edge with the eight items of design §3.1 plus the bottom group; one side panel that shows the active view; collapse by clicking the active item or Escape. Move the existing components into the views exactly as listed in design §3.1 (their internals unchanged in this task). Map picking (reference point, event-log location, task drawing) keeps working and shows the "click on the map" hint. Add `activeView` and `panelOpen` to `shared/ui-state` with explicit actions. Each rail item is gated by the same capabilities as the component it opens.

- AC: 1. Every component that was in the old column is reachable from exactly one rail view (test lists them). 2. Keyboard: arrow keys move in the rail, Enter opens, Escape collapses; focus moves into the panel on open and back to the rail item on close. 3. Layout mirrors in Hebrew (rail on the right). 4. EXERCISE banner, stream health, and incident switcher remain visible on every view (FR-217). 5. A user without a view's capability does not see its rail item. 6. Picking on the map from Places, Log, and Tasks still produces the same results as before (existing tests pass, updated only for the new navigation).
- Dependencies: S6U-02.

**S6U-04 (#264): Floating top bar.** Owner: `app-shell` (composition), `panels` (summary selectors). Design §3.3.
Glass top bar with: incident name and switcher, first unresolved subject (+N), elapsed time, coverage % with estimate marking, active searchers count, stream health, empty alerts slot. All values from existing selectors; time from the injected clock. Clicking the subject opens the Subjects view.

- AC: 1. Figures equal the values shown in the Overview view for the same state (test with a fixture). 2. Subject fields respect what the user may see (no field that the subjects panel hides). 3. Figures use tabular numbers and do not shift the layout when they change (snapshot of widths with two values). 4. Hebrew and English, RTL and LTR.
- Dependencies: S6U-03.

**S6U-05 (#265): Camera: keep the tilt, fly smoothly, respect the chrome.** Owner: `map-rendering`, `app-shell`. Design §4.1, §5.
Initial view frames the search area tilted (55–60°). Focus actions (participant, team, task, search area; FR-711) fly with `--duration-camera` and keep the current pitch and bearing; camera padding equals the visible chrome (rail, panel, top bar, chat dock) so targets are never under a panel; user input interrupts a flight. Add a "top-down" toggle and a "frame search area" button to the map controls (glass group, design §3.6). Reduced motion jumps instead of flying.

- AC: 1. Unit tests of `cameraFor`: pitch and bearing kept; padding applied; top-down mode yields pitch 0. 2. FR-711 AC 1: each focus action frames its target inside the visible map area (not under the panel), tested for open and collapsed panel. 3. With reduced motion, the camera command has duration 0. 4. Keyboard access to the new controls (FR-701 AC 2).
- Dependencies: S6U-03.

**S6U-06 (#266): 3D buildings.** Owner: `map-rendering` (style). Design §4.2, §4.6.
Add a `fill-extrusion` layer from the base map source's `building` layer, colors from `--map-building` and `--map-building-top`, opacity 0.85, visible from zoom 14 with a fade to zoom 15. Ensure deck.gl operational layers are drawn above buildings without depth occlusion.

- AC: 1. Style unit test: the layer exists, reads height and base from the tile fields, has the zoom range, and takes colors from tokens (no literals). 2. At the default search-area view the layer is not drawn (zoom below 14). 3. Manual check recorded in the PR with screenshots: a street in Be'er Sheva at zoom 16, pitch 60, shows extruded buildings, and a participant marker placed behind a tall building stays visible. 4. Layer order matches design §4.6.
- Dependencies: S6U-05.

**S6U-07 (#267): Role badges.** Owner: `map-layers`, `map-rendering` (atlas), `panels`, `shared/ui`. Design §4.3.
Badge model: a pure function from a participant (qualifications) and the teams (leader) to an ordered list of role codes, in `map-layers` (engine-neutral) and reused by the list. Show all badges in the participant list, the floating card, and details; on the map at most two plus "+". Add the glyphs to the icon atlas from the same SVG sources. The Incident Commander badge is prepared but not shown (OQ-042).

- AC: 1. Unit tests of the badge function: medic, armed, leader, combinations, order, unknown qualification ignored, cap of two plus "+" on the map. 2. FR-308 AC 2 still holds (filtering by Medical shows only medics). 3. Each badge has a translated tooltip and accessible name. 4. Descriptor test: badge data stays engine-neutral (no map-library type).
- Dependencies: S6U-02, S6U-03.

**S6U-08 (#268): Selection: floating card and dimming.** Owner: `panels` (card), `map-layers`, `map-rendering`, `app-shell` (placement). Design §3.4, §4.4 items 1, 3, 4.
On selection: the camera flies (S6U-05), other markers fade to `--dim-unselected` (never markers in No comms or Lost contact, never coverage or tasks), the floating card opens next to the marker, follows it, and flips near screen edges; the list row is highlighted and scrolled into view. "Details" opens the Searchers view with the full details. Escape, map click, or the close button deselects and reverses everything.

- AC: 1. FR-704 AC 1 still holds (selecting on map or list opens details and highlights). 2. Descriptor test: dimming applies only to unselected markers in normal comm status. 3. Card position function unit-tested: never covers the marker, flips at the edges, mirrored in RTL. 4. Card content from live state only; "time since last update" refreshes live. 5. Keyboard: the card is reachable and closable with Escape.
- Dependencies: S6U-05, S6U-07.

**S6U-09 (#269): Glowing track of the selected searcher.** Owner: `incident-state` (selected-track loading), `map-layers`, `map-rendering`. Design §4.4 item 2, §4.6.
When a participant is selected, load their track with the existing tracks client (`participationId` filter, same refresh cadence as the raw-track store) and draw it as a glowing line on the terrain: wide soft halo plus thin bright core, only points marked used or low-accuracy. The line draws along its length on appear and fades on deselect. The raw-track view (FR-611) keeps its own diagnostic style and is not changed.

- AC: 1. Loading starts on selection and stops (timers cleared, request aborted) on deselection or another selection (unit tests with an injected clock). 2. Descriptor tests: excluded and outside-window points are not part of the glowing line; the line ends at the latest known position. 3. FR-611 AC 1 unchanged (existing raw-track tests pass). 4. No React render per animation frame (conventions §8 rule 1).
- Dependencies: S6U-08.

**S6U-10 (#270): Movement tails.** Owner: `map-layers`, `map-rendering`. Design §4.5, §4.6.
A bounded per-participant history of received positions (last 2 minutes, at most 60 points, configurable) kept in `map-layers` and drawn as a line whose opacity fades toward the oldest point. New toggleable layer "Movement tails" with a legend entry, on by default. Removed participants lose their tail.

- AC: 1. Unit tests: bound by time and by count; never extends beyond the last received position (FR-703 AC 2); history cleared on participant removal and on incident switch. 2. FR-702 AC 1–2: the layer toggles independently and has a legend entry. 3. Memory stays bounded with 50 participants over 30 minutes of the fixture (test). 4. Descriptors memoized: an unchanged participant keeps the same object identity (conventions §8 rule 2).
- Dependencies: S6U-05.

**S6U-11 (#271): Restyle the panel contents.** Owner: each feature for its own components (`panels`, `teams`, `tasks`, `incidents`, `event-log`). Design §2, §3.2.
Move every panel's content to the `shared/ui` primitives and tokens: glass cards, list rows with hover and selected states, icon buttons with tooltips, badges, consistent spacing and headings, empty states. One PR per feature folder is allowed (S6U-11a to S6U-11e) to keep reviews small. No behavior change. Also (Product Owner, 2026-11-29): restyle the map attribution and the map data notices in `map-rendering` as dark glass chips with the glass tokens; the attribution and notice text stay visible and complete (licence requirement), only their style changes.

- AC: 1. All existing component tests pass, updated only for structure, not for behavior. 2. No color or z-index literal in any feature CSS (Stylelint rule, conventions §11). 3. Contrast audit of each panel passes. 4. Hebrew and English screenshots of each view attached to the PR. 5. The attribution and notices chips use only tokens, and their text is still visible in `he`/RTL and `en`/LTR (checked by `tests/e2e/src/c2-layout.spec.mjs`).
- Dependencies: S6U-03, S6U-07.

**S6U-12 (#272): Chat dock (reserved).** Owner: `app-shell`. Design §3.5.
The glass dock under the top bar on the inline-end side, collapsible to its header, with an empty state; its height is part of the camera padding (S6U-05). It takes no data and has no send control.

- AC: 1. Expand and collapse with mouse and keyboard; state kept for the session. 2. Mirrored in Hebrew. 3. The dock never covers the map controls or the selected participant's card (card placement takes the dock into account).
- Dependencies: S6U-03, S6U-05.

**S6U-13 (#273): Other screens and page transitions.** Owner: `app-shell`, `incidents`, `administration`, `auth`. Design §3.7, §5.
Home, incident list, administration, and authentication screens use the tokens, font, glass cards, and primitives; route changes fade with `--duration-slow`; user menu gains the "Glass effects" switch (design §2.3).

- AC: 1. Existing tests pass, updated only for structure. 2. Reduced motion removes the page transition. 3. Glass switch toggles `data-glass` for the session. 4. Contrast audit passes.
- Dependencies: S6U-02.

**S6U-14 (#274): End-to-end specs and demo runbook.** Owner: `tests/e2e`, `docs/runbooks`.
Update the C2 end-to-end specs of S6-28 for the new navigation (rail views instead of the column) and add specs for: open and collapse a view, select a participant (card, dimming, trail present), Escape deselects, language switch mirrors the rail. Update the demo runbook with §4 of this file.

- AC: 1. All C2 end-to-end specs pass locally against the fixture setup of S6-28. 2. The runbook lists every demo step of §4 with expected results.
- Dependencies: S6U-04 to S6U-13.

**S6U-15 (#275): Performance and design review.** Owner: `apps/c2-web`, `docs/performance`.
Measure FPS on the reference C2 workstation (method of S1-12) with 50 participants, buildings in view, tails on, a selected trail, panel open, glass on; then with glass off. Run the contrast audit of all screens. Record results and decide the glass default (design §2.3 rule 3).

- AC: 1. Results in `docs/performance/c2-ui-fps.md` (≥ 30 FPS required, 60 target; NFR-106). 2. If glass on fails NFR-106, the default is switched to off in the same PR. 3. Contrast audit table in the same document (NFR-904 AC 1). 4. A design-review checklist against design §1–§6 filled in, with screenshots in Hebrew and English.
- Dependencies: S6U-14.

## 7. Execution Rules (one lane: Claude Code)

Order: S6U-00 → S6U-01 → S6U-02 → S6U-03 → S6U-04 → S6U-05 → S6U-06 → S6U-07 → S6U-08 → S6U-09 → S6U-10 → S6U-11 (a–e) → S6U-12 → S6U-13 → S6U-14 → S6U-15.

The rules of `sprint-06.md` §8.1 apply, with `integration/sprint-06-ui` in place of `integration/sprint-06` and without the gate of rule 7:

1. One task at a time, in the order above. Before each task: `git fetch origin`, branch `task/<issue>-<slug>` from `origin/integration/sprint-06-ui`.
2. Follow `AGENTS.md` and `docs/conventions/c2-web.md`; read the design sections named in the task.
3. Local checks replace CI (D11 of Sprint 6): `npm run format:check && npm run lint && npm test && npm run build`; paste the summary in the PR; label `ci-pending`.
4. PR against `integration/sprint-06-ui`; review by the `reviewer` subagent, which also checks the task against `docs/design/ui-direction.md`; fix findings; merge your own PR into `integration/sprint-06-ui` with a merge commit.
5. Never push to `main`, never force-push, never delete branches, never bypass hooks.
6. Do not stop to ask. When something is ambiguous, add an open question with the interim choice, follow it, and list it in the PR. A visual choice not covered by the design document follows the closest rule in it and is listed in the PR for the Product Owner.
7. A task whose AC cannot be met is reported in its PR and not merged; continue with the next task whose dependencies are met.
8. At the end, write the run report as a comment on the integration PR: done, not done, open questions, screenshots of the demo steps.

## 8. Risks and Notes

| Risk                                                | Mitigation                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Blur over the WebGL map lowers FPS                  | Blur only on fixed chrome; fallback switch; S6U-15 decides the default              |
| Moving the panels breaks the S6-28 end-to-end specs | S6U-14 updates them; S6U-03 keeps component tests by behavior, not by layout        |
| Glass reduces text contrast over light terrain      | Contrast measured over the lightest map color; opacity raised until 4.5:1           |
| Dimming could hide a searcher in trouble            | No comms and Lost contact never dimmed; dim value 0.6, not lower                    |
| Buildings hide markers in tilted views              | Operational layers drawn above buildings without depth test; checked in S6U-06 AC 3 |
| Large restyle PRs are hard to review                | S6U-11 split per feature folder                                                     |

## 9. Dependency Overview

```mermaid
flowchart LR
  U00[S6U-00 Setup] --> U01[S6U-01 Tokens, font, icons]
  U01 --> U02[S6U-02 Primitives]
  U02 --> U03[S6U-03 Layout and rail]
  U03 --> U04[S6U-04 Top bar]
  U03 --> U05[S6U-05 Camera]
  U05 --> U06[S6U-06 Buildings]
  U02 --> U07[S6U-07 Role badges]
  U03 --> U07
  U05 --> U08[S6U-08 Selection and card]
  U07 --> U08
  U08 --> U09[S6U-09 Selected trail]
  U05 --> U10[S6U-10 Movement tails]
  U03 --> U11[S6U-11 Restyle panels]
  U07 --> U11
  U03 --> U12[S6U-12 Chat dock]
  U05 --> U12
  U02 --> U13[S6U-13 Other screens]
  U04 --> U14[S6U-14 E2E and runbook]
  U06 --> U14
  U09 --> U14
  U10 --> U14
  U11 --> U14
  U12 --> U14
  U13 --> U14
  U14 --> U15[S6U-15 Performance and review]
```
