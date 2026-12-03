# Sprint 6-UI Demo Runbook (S6U-14)

| Field | Value |
| --- | --- |
| Task | S6U-14 (#274) |
| Demo script | [sprint-06-ui.md](../backlog/sprint-06-ui.md) §4 |
| Design | [ui-direction.md](../design/ui-direction.md) |
| Builds on | [sprint-06-demo.md](sprint-06-demo.md) (Compose stack, prerequisites, troubleshooting) |
| Audience | Product Owner, or any developer who wants to see the C2 look and feel |

Every step of the Sprint 6-UI demo script is listed below with its expected result. The **Check** column says how the step is verified: `e2e` (automated, `tests/e2e`), `unit` (automated, component or unit test named in the task), or `manual` (only by looking at the screen; screenshots of the Product Owner check are in `docs/design/screenshots/`).

## 1. Start

Two ways to run the screen. Pick one.

**Full stack (the demo):** follow [sprint-06-demo.md](sprint-06-demo.md) §2 to start Compose with `--profile full`, create the Incident Commander, and open an Exercise incident with the 8 simulated searchers. Open the C2 at `http://localhost:5173`.

**Fixture setup (no backend, no Keycloak):** this is the setup the automated checks use.

```bash
npm ci
npx sar-fixture-gen --out apps/c2-web/public/fixtures/demo.json
VITE_FEED=mock VITE_MOCK_FIXTURE_URL=/fixtures/demo.json \
  VITE_MAP_VECTOR_TILEJSON=https://tiles.openfreemap.org/planet \
  VITE_MAP_TERRAIN_TILEJSON=https://tiles.mapterhorn.com/tilejson.json \
  VITE_MAP_GLYPHS=https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf \
  npm run dev -w @sar/c2-web
```

The fixture setup has no user administration (the administration screen says so) and the sign-in card is not shown to a signed-in user.

## 2. Demo steps

| # | Step | Expected result | Check |
| --- | --- | --- | --- |
| 1 | Open an Exercise incident. | The map fills the screen and is tilted, framing the search area. The EXERCISE banner is shown. The top bar shows the subject, elapsed time, coverage %, and the number of active searchers. Nothing is hidden behind the rail, the top bar, or the map controls. | e2e (`c2-layout`: no overlaps in he and en at two sizes), manual (look) |
| 2 | Click "Searchers" in the rail. | The side panel slides in from the inline-start edge. Role badges appear next to the names: a medic, an armed searcher, a Team Leader. | e2e (`c2-views`: the panel opens with the view name), unit (role badges, S6U-07) |
| 3 | Click a searcher on the map. | The camera flies to them and keeps the tilt. Their track draws in glowing cyan. The other searchers dim. The floating card opens next to the marker and follows the moving searcher. Press Escape: the card and the dimming go, the track goes, and the panel stays open. | e2e (`c2-views`: card opens by selecting in the list; Escape clears the selection and keeps the panel), unit (dimming descriptor, card placement, S6U-08 and S6U-09), manual (camera, glow) |
| 4 | Zoom into a built-up area. | Dark 3D buildings fade in. Markers and tracks stay visible above them. | manual (look; buildings are drawn without depth test, S6U-06 AC 3) |
| 5 | Open Tasks, Teams, Log, Places, Layers in turn. | The views cross-fade inside the same panel; the panel frame does not move. Clicking the active rail item collapses the panel. | e2e (`c2-views`: a view switch keeps the panel; the active item collapses it), unit (view switching, S6U-03) |
| 6 | Show movement tails on all searchers; turn the tails layer off and on in Layers. | Each searcher has a short tail of recent movement. The Layers switch removes and restores the tails. | unit (movement tails, S6U-10), manual (look) |
| 7 | Expand and collapse the chat dock (empty state). | The dock expands with the slow duration (360 ms, instant under reduced motion) to the message area "Messaging will appear here"; it collapses back. | unit (chat dock, S6U-12), manual |
| 8 | Switch to Hebrew. | Everything mirrors without a reload: the rail moves to the inline-end edge (right), the panel slides in from the right, the texts are Hebrew. | e2e (`c2-views`: the rail moves from left to right and back, `dir` changes), unit (`renderWithLocale` in he and en) |
| 9 | Turn on reduced motion in the OS: transitions become instant. Turn glass off in the user menu. | With reduced motion, the page and view transitions do not animate. With glass off (`data-glass="off"` on the app root), the panels and the top bar lose their blur and are opaque. | unit (route fade reduced motion, S6U-13 AC 2; glass switch, S6U-13 AC 3), manual (look) |
| 10 | Show the performance report and the contrast audit. | The FPS report with everything on is in `docs/performance/c2-ui-fps.md` (30 FPS required, 60 target, NFR-106). The contrast audit passes (every text and background pair is at least 4.5:1, including the glass pairs over the map colors). | `npm run lint:contrast -w @sar/c2-web` (automated), report (S6U-15) |

## 3. Not automated

- The look of the real map (camera, glow, buildings, tails, dimming): manual, on the reference workstation, with the screenshots of the Product Owner check (OQ-036 to OQ-041 and the S6U-06 and S6U-08 notes in the PRs).
- Steps 4, 6, 7, and 9 are checked by eye; they have unit tests for their logic, not for their pixels.
- Step 2's role badge colors are checked against the contrast audit, not by a screenshot test.

## 4. Known gaps

- The full-stack browser flow (`tests/e2e/src/sprint6-c2.spec.mjs`, demo steps 3 to 11 of Sprint 6) needs the Compose stack and Keycloak. It was written for the column layout of Sprint 6 and has not yet been updated for the rail; run it on the stack before the demo, and open the rail view before each panel interaction.
- OQ-052: the administration screen and the sign-in card are not visible in the demo; they need a real backend and a signed-out session for the Product Owner check.
- OQ-051: the event log has the glass tokens only, without the shared list-row and empty-state primitives (S6U-11e interim).

## 5. Commands

```bash
npm run e2e:c2-layout -w @sar/e2e   # needs the C2 dev server (fixture setup)
npm run e2e:c2-views -w @sar/e2e    # needs the C2 dev server (fixture setup)
npm run lint:contrast -w @sar/c2-web
npm run e2e:sprint6-c2 -w @sar/e2e  # needs the full Compose stack
```
