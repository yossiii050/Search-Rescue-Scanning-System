# Field Web UI Direction

| Field | Value |
|---|---|
| Version | v1.1 (Sprint 8 planning; v1.1 adds §8 craft bar) |
| Date | 2026-12-07 |
| Decider | Yossi (Product Owner); written by the architect on the Product Owner's delegation of 2026-12-07 |
| Related | ADR-0026, ADR-0017, ADR-0013; `docs/design/ui-direction.md` (C2, the shared look); FR-217, FR-301–307, FR-317, FR-503, FR-505, FR-508, FR-512, FR-515, FR-806, FR-807, FR-811, FR-1008; NFR-903, NFR-905, NFR-904, NFR-1001 |

The visual and interaction specification of `apps/field-web` (ADR-0026). It changes no requirement: where it touches one, the requirement wins and the conflict goes to `docs/open-questions.md`.

**Guiding principle:** the searcher is walking, often with one hand, often in sunlight, sometimes stressed. Every screen answers three questions at a glance: *Am I being tracked right now? Is my data getting through? How do I call for help?* Beauty serves those three answers.

---

## 1. Character

- Same family as the C2 (`ui-direction.md` §2): dark operational ground, one cyan accent, glass chrome over a full-screen map, calm motion, Heebo type, Tabler icons. A searcher who later sees the C2 recognizes the product.
- **Field differences:** larger type, larger targets, higher contrast. Glass is used for the top status bar and the bottom sheet only; cards and dialogs are opaque (`--glass-bg-strong` without blur) for readability in sunlight and for GPU and battery.
- Status colors carry meaning and always come with an icon and a word (never color alone): green = collecting and sent, amber = attention (settling GPS, buffering, low battery, low accuracy), red = critical (SOS, critical broadcast, stopped).

## 2. Tokens

Field tokens live in `apps/field-web/src/ui/styles/tokens.css`, copied from the C2 token values (`apps/c2-web/src/shared/styles/tokens.css`) and extended. The C2 file is not imported (module boundary). New or changed values:

| Token | Start value | Use |
|---|---|---|
| `--font-size-body` | 17 px | Body text (iOS default reading size) |
| `--font-size-label` | 15 px | Secondary labels; nothing smaller than 13 px |
| `--font-size-figure` | 28 px, weight 600, tabular | Live figures on the status sheet (time scanning, distance, accuracy) |
| `--touch-min` | 48 px | Minimum target (NFR-905); primary actions 56 px |
| `--status-ok` | `#3ddc97` | Collecting, sent |
| `--status-warn` | `#ffb020` | Settling, buffering, low accuracy, low battery |
| `--status-critical` | `#ff4d4f` | SOS, critical messages, collection stopped |
| `--safe-top`, `--safe-bottom` | `env(safe-area-inset-*)` | iPhone notch and home indicator |

Every text pair is checked for 4.5:1 (NFR-904) against the darkest and lightest map colors, as in the C2.

## 3. App Structure

Portrait only, one column, max content width 480 px (centered on larger screens). Navigation is a stack, not tabs: the searcher is always in one obvious place.

| Screen | Shown when | Content |
|---|---|---|
| Sign-in | No session | Product name and logo mark, "Sign in" and "Create account" (Keycloak hosted pages), language switch |
| Incidents | Signed in, no active participation | Field incident list (FR-301): name, type, Exercise marking, "Not accepting joins" state; pull to refresh; empty state |
| Join | An incident is chosen | Data notice with a required checkbox (FR-303), then "Request to join" |
| Waiting | `pending-approval` or `awaiting-team` (FR-305, FR-306) | Clear status, what happens next, cancel request; critical actions visible from `awaiting-team` (FR-806 AC 2) |
| Readiness | Before join request and before Start scan (FR-304) | Checklist: blocking items (red, with a "Fix" button and short instructions) and warning items (amber) |
| Field (main) | `joined`, `scanning`, `paused` | Full-screen map, top status bar, bottom sheet, critical actions button |
| Critical message | A `requiresAck` downlink message arrives | Full-screen takeover until acknowledged (FR-811 AC 2) |
| Disconnected / removed | `incident-disconnect`, `participation-removed`, `user-blocked` | General message only, own state, check-out, critical actions (FR-1008 AC 3); incident data already purged |
| Checked out | After confirmation | Summary (time, distance, "all data sent" or "N reports still sending"), back to Incidents |

**EXERCISE** tag: a compact amber tag with an icon and text in the status area of every screen of an Exercise incident, critical takeovers included, not dismissible and in view while scrolling; absent on Sign-in and Incidents (FR-217, S10-10).

## 4. Field Screen

### 4.1 Map

- Full screen, 2D top-down by default (a walking searcher needs orientation, not a cinematic tilt); a toggle offers a 45° tilt. Follows the user, with a "re-center" button when panned away.
- Layers, bottom to top: base map (field dark style), search area circle (thin), assigned task area (cyan fill 12%, 2 px cyan outline), own track (cyan line, glowing core), own position (dot with heading wedge when heading is known, and the accuracy circle at the reported radius).
- Accuracy circle color follows §1: normal, amber when worse than the low-accuracy threshold (FR-512).

### 4.2 Top status bar (glass, always visible)

Left to right (mirrored in RTL): collection state chip (`Scanning` green / `Paused` gray / `Not collecting` / `Safety tracking`, FR-515 AC 4), GPS chip (accuracy in meters, amber "Settling" while above the low-accuracy threshold), link chip (`Sent` / `Saving locally · N` when the buffer holds reports, FR-505 AC 1), battery chip when the browser exposes it (iOS does not, so it is hidden there).

### 4.3 Bottom sheet

Two heights: collapsed (one row: big primary action) and expanded (details). One-hand zone: all primary controls in the lower third (NFR-905).

- Primary action, 56 px, full width: `Start scan` (from `joined`, after readiness) / `Pause` / `Resume`.
- Expanded: current task (name, instructions, assignment status), team and leader, time scanning, distance walked, "Check out".
- Hidden-time notice: after the page was hidden while collecting, a one-line amber notice "Tracking paused for 2 min while the app was closed. Keep the app open while searching." (ADR-0026 rule 7).

### 4.4 Critical actions (FR-806, NFR-903)

- A round red **SOS** button, 64 px, fixed at the bottom corner (trailing side), above the sheet, on every participating screen.
- Tapping it opens the critical action panel: three large items, **SOS**, **Subject found**, **Critical finding**, each sent by **press-and-hold 1.5 s** with a filling ring (FR-806 AC 1). A screen-reader alternative: a focusable button that opens a confirm step.
- After sending: the item shows `Sending…` → `Delivered` (FR-508 AC 3), then offers "Add details" (text, FR-806 AC 3) and "Cancel – false alarm" (FR-807).
- An open SOS shows a red persistent strip "SOS sent · delivered 14:02" until `priority-event-resolved` arrives.

### 4.5 Critical message takeover (FR-811)

Full-screen, red-bordered glass, the message in large type (template text from i18n when `templateCode` is known), time received, one `Acknowledge` button (56 px). Two-tone sound once sound is enabled (the readiness check asks for it with one tap); vibration only where the browser supports it. Queued messages show "1 of 2". Escape and back do not close it.

### 4.6 Toasts

Field notifications (`field-notification` codes) and resolved events appear as toasts at the top, below the status bar: at most 2, 5 s each, never over a takeover.

## 5. Readiness (FR-304, web version per ADR-0026 rule 1)

| Item | Kind | Pass when |
|---|---|---|
| Location permission | Blocking | Permission granted |
| Position fix | Blocking | A fix was received |
| Keep the app open | Blocking (acknowledge) | The searcher confirms they understand tracking stops when the app is closed or the screen locks |
| Installed to home screen (iPhone) | Warning | `display-mode: standalone`; otherwise show the 3-step "Share → Add to Home Screen" guide |
| GPS accuracy | Warning | Accuracy at or below the low-accuracy threshold ("Settling…" with a live value until then) |
| Sound for alerts | Warning | The searcher tapped "Enable sound" |
| Battery | Warning | Battery known and above the low threshold; "Not available on this phone" on iOS (no fake value) |

Blocked attempts are not sent (FR-304 AC 3). The final item list follows the Product Owner's device results (S8-08); a change of a blocking item is an open question, not a silent edit.

## 6. Motion and Feedback

- Transitions between screens: slide 200 ms; sheet: spring-free ease-out 250 ms; reduced motion: fade only.
- The press-and-hold ring is the only "progress" animation; it must be smooth at 60 fps on the iPhone.
- No decorative animation on the field screen while scanning (battery).

## 7. Accessibility and Language

- RTL and LTR from logical CSS properties only; the map controls and the SOS button mirror.
- Every icon button has an accessible name; the takeover uses `role="alertdialog"`; focus moves to its button.
- Hebrew and English screenshots of every screen are part of the Definition of Done of each UI task.

## 8. Craft Bar (it must not look AI-made)

The Product Owner's bar (2026-12-07): the app must look designed by a professional product team. A screen that breaks one of these rules is not done.

1. **One grid.** Spacing only from the 4 px scale (4, 8, 12, 16, 24, 32, 48); one corner radius family (8 for controls, 16 for cards and sheets); alignment checked on every screenshot.
2. **No generic AI look:** no purple or rainbow gradients, no glowing blobs, no emoji as icons, no stock "hero" illustrations, no centered card stacks with identical drop shadows, no lorem or placeholder copy, no "Welcome back! 👋".
3. **Real copy.** Short, specific, written for a searcher in the field, in natural Hebrew (not translated English) and in English. Buttons are verbs ("Start scan", "התחל סריקה"). Every empty, loading, and error state has its own sentence that says what to do next.
4. **Hierarchy by size and weight, not by color.** At most one primary action per screen; status colors only for status (§1).
5. **Own identity.** A simple app mark (geometric, one color on the dark ground) used for the icon, the splash, and the sign-in screen; no stock icon as the logo.
6. **Native feel on iPhone.** Safe areas respected, no text selection on controls, no blue tap highlight, no layout jump when the keyboard opens, 60 fps transitions, system-like sheet behavior.
7. **Details.** Tabular figures for live numbers, consistent icon size and stroke, real loading skeletons instead of spinners where content has a shape, pressed states on every control.
8. **Review.** Every UI task compares its screenshots with this document before it is pushed; S8-27 runs a full design review and one round of fixes.

## Status tones (Sprint 14, accepted by delegation)

The field app uses the same five tones as the C2 ([ui-direction.md](ui-direction.md) §2.6) through its own tokens, each with an icon and a word: working = `--status-ok` (scanning: filled chip, radar icon), waiting = neutral (paused: pause icon; not tracking), warning = `--status-warn` (safety tracking, weak GPS, saving, low battery), critical = `--status-critical` (SOS and critical messages), ended = muted text.

