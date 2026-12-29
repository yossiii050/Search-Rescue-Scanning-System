# Sprint 14: UI and UX Upgrade

| Field | Value |
|---|---|
| Date | 2026-12-29 |
| Planner and executor | Claude Code, by the Product Owner's delegation of 2026-12-29 |
| Base | `main` after Sprint 13 |
| Related | NFR-106, NFR-107, NFR-904, NFR-1001; FR-601, FR-610, FR-706, FR-802; ADR-0008, ADR-0017, ADR-0026; [ui-direction.md](../design/ui-direction.md), [field-web-direction.md](../design/field-web-direction.md) |

## 1. Goal

The Product Owner asked for a UI and UX upgrade: animation, user experience, and colour. By the end of the sprint the C2 and the field app keep their identity (dark C2 with a cyan accent, dark field app with a lime primary action) and are easier to read at a glance and livelier to use:

1. A state has one colour and one icon everywhere, in both apps.
2. The commander sees the incident as figures and bars, not as lists of text.
3. Every command shows that it was taken, is running, and succeeded or failed.
4. Screens, panels, and live figures move smoothly, and stay still under reduced motion.
5. Before and after screenshots, in Hebrew and English, so the Product Owner can steer the style.

A different visual identity (another palette or type) is not assumed; it is a new direction for the Product Owner to ask for.

## 2. Delegation and rules

As Sprint 13 (§2 there). A change to a design document is committed as "Accepted by delegation (2026-12-29)". In every task: colours and durations come from tokens only; every new text pair is added to `contrast-pairs.json` and passes (NFR-904); state is never shown by colour or motion alone; RTL through logical properties; `prefers-reduced-motion` turns movement off; no new runtime dependency unless the task says why.

## 3. Tasks, in order

**S14-01: Before screenshots and status colours.** `apps/c2-web`, `apps/field-web`, `docs/design`.
- AC: 1. Screenshots of the main screens of both apps as they are, under `docs/design/screenshots/s14/before`. 2. Status tokens (working, waiting, warning, critical, ended) with an icon each, documented in both design documents and used for participant, task, and incident states. 3. The contrast check passes.

**S14-02: Commander view** (FR-706, FR-610). `apps/c2-web`.
- AC: 1. The commander summary shows stat tiles for participants and open alerts, and a bar for coverage with its estimate marking. 2. A tile with a problem (open Critical alert, lost contact) stands out and opens its view.

**S14-03: Motion** (NFR-106, NFR-107). `apps/c2-web`, `apps/field-web`.
- AC: 1. Panels, sheets, cards, list items, and toasts enter and leave with the existing duration tokens. 2. Live figures change without jumping. 3. The critical takeover appears no later than before. 4. Under reduced motion nothing moves.

**S14-04: Action feedback and empty states.** `apps/c2-web`, `apps/field-web`, `packages/i18n`.
- AC: 1. A command button shows that it is running and cannot be pressed twice. 2. Success and failure are announced, visibly and to a screen reader. 3. Every empty or loading list says what it is waiting for.

**S14-05: Field app screen** (FR-601, NFR-904). `apps/field-web`.
- AC: 1. The status strip fits one row at 393 px in both languages. 2. Scanning is unmistakable at arm's length (state colour, icon, and text). 3. Touch targets stay at least 44 px (the existing test).

**S14-06: After screenshots and result.** `docs/design`, this file.
- AC: 1. The same screens under `docs/design/screenshots/s14/after`. 2. The result of each task is recorded here.

*Cut line.*

**S14-07: Light theme for the C2** for use in daylight.

## 4. Out of Scope

New functions, contract changes, the map's base data, and everything that needs the Product Owner's devices. The searcher's map (FR-406, FR-613) is Sprint 15.

## 5. Result (2026-12-29)

| Task | Result |
|---|---|
| S14-01 | Done. Before screenshots; five status tones with an icon each (ui-direction §2.6, field-web-direction), shown as state badges in the participant, team, task, assignment, accountability, and incident views of the C2. The map keeps its own participant colours, which show communication status. |
| S14-02 | Done. Stat tiles for participants, lost contact, and open alerts (a tile with a problem stands out and opens its view); coverage bars with the estimate marking. The commander's figures are now first in the overview, and the empty chat dock starts collapsed (ui-direction §3.5). The screenshot fixture has no coverage figures, so the bars show only in the tests. |
| S14-03 | Partly. List rows, notices, toasts, and the accepted-command message enter with the duration tokens; panels and sheets already moved. Toasts, notices, and rows leave at once: an exit animation is not built. The critical takeover is unchanged. Reduced motion stops everything, repeating animations included. |
| S14-04 | Done for command buttons: the pressed button shows a spinner and stays disabled. Each accepted command of the C2 is announced; a refused one is shown in place as before. The lists checked already say what they wait for. |
| S14-05 | Done. The status strip is one row at 393 px in both languages (a browser test checks it), scanning is a filled chip, and on the field screen toasts keep clear of the strip and of the SOS button. The browser tests, touch targets included, pass. Left: on a short screen with a tall status area a toast can still cover part of "Report a finding", or the edge of the SOS button while its hint shows, for the 5 s it lasts. |
| S14-06 | Done. After screenshots. The base map is blank in them: the map tile hosts are not reachable from the build session. |
| S14-07 | Not done (below the cut line). |
