# ADR-0026: Interim Web Field Client (`apps/field-web`)

| Field | Value |
|---|---|
| Status | **Accepted** (merged with the Sprint 8 planning PR #337, 2026-12-07; amended 2026-12-07, see below) |
| Date | 2026-12-07 |
| Decider | Yossi (Product Owner) |
| Related | ADR-0004 (rule 8), ADR-0005, ADR-0007, ADR-0008, ADR-0009, ADR-0010, ADR-0011, ADR-0013, ADR-0017, ADR-0025; ICD-001 (ICD1-OP-2), ICD-004 §4; OQ-062, OQ-063, OQ-064 to OQ-067; `docs/research/2026-12-searcher-web-prototype-findings.md`; FR-301–307, FR-317, FR-503–505, FR-508, FR-509, FR-512, FR-515, FR-806, FR-807, FR-811, FR-1008–1012; NFR-301, NFR-303, NFR-501, NFR-502, NFR-606, NFR-903, NFR-905, NFR-1001, NFR-1002 |

## Context

- ADR-0010 chose React Native with Expo for the field app. Its iOS path (unsigned IPA on a macOS CI runner, sideloaded with a free Apple ID, 7-day expiry) was never run: S1-13 (#14) is open and every device row of `spikes/mobile-feasibility/REPORT.md` is "Not run yet". Sprint 8 cannot start the React Native app on the iPhone until that path works or a Mac and a paid account are arranged (ADR-0010 §6, DD-7).
- ADR-0010 already foresees "interim iPhone demos use a browser client, foreground only", and ADR-0004 rule 8 makes every field API browser-callable (bearer token, CORS).
- The searcher web prototype (2026-12-07) ran on the Product Owner's iPhone as an installed PWA over Tailscale Serve: GPS works in the foreground (about 1 fix per second, 3 to 6.5 m after warm-up), wake lock works and must be reacquired on return, storage is persistent, sound works after a gesture. Location stops completely while the page is hidden (0 fixes in a 34 s lock). Vibration is absent; Web Push was not tested.
- The Product Owner wants the next sprint to produce a polished, professional searcher screen running on the iPhone in the browser (2026-12-07), and asked whether it should exist at all (OQ-062).
- The user participation flows (join, approval, owned participation state, user check-out) are not yet in ICD-004 (§4 "Planned"). A real user therefore cannot send data yet with any client.

## Options

| Option | Pros | Cons |
|---|---|---|
| A. Wait for the React Native path (run S1-13 first) | One field client only; background location | Blocks the field side for an unknown time (macOS CI, sideloading, 7-day re-signing); nothing to show on the iPhone in Sprint 8 |
| B. Interim web field client (PWA) beside the React Native app, foreground only, built to the same contracts and the same internal interfaces | Works on the iPhone today with no signing; same stack as the C2 (ADR-0008); shares `packages/contracts`, `packages/api-client`, `packages/i18n`; proves the field UX and the device logic early; the pure core can later move into a package that the React Native app reuses | Cannot meet NFR-502 (background) or measure NFR-501 (battery) on iPhone; must be honest about foreground-only collection; a second client to keep |
| C. Make the web client the product field app (supersede ADR-0010) | One codebase for C2 and field | Background location is impossible on iPhone web (finding 1); would break FR-304 AC 1, FR-505 in a pocket, NFR-502. Rejected |

## Decision

**Option B.** ADR-0010 is unchanged: the React Native app stays the product field app and the only client that can claim background operation.

1. **Scope and honesty.** `apps/field-web` is an interim, foreground-only field client for exercises, demos, and quick use when the app is not installed. It never claims NFR-501 or NFR-502. Its readiness check replaces the background-permission item of FR-304 AC 1 with a blocking "keep the app open, screen on" item and shows the limitation in plain words (OQ-064).
2. **Stack.** React + TypeScript (strict) + Vite, as the C2 (ADR-0008); `react-router`, `i18next`/`react-i18next`, `oidc-client-ts`, and `maplibre-gl` at the C2's pinned versions. Installable PWA (manifest, service worker). The service worker serves the network first, versions its caches, and exposes the app version (spike lesson). Development access from the phone is over HTTPS through Tailscale Serve, as for the C2 (`deploy/compose/README.md`).
3. **Scanner abstraction (ADR-0011 §3).** The app has the same internal split as the mobile app of architecture §7.2:
   - `LocationProvider` (interface): `BrowserGeolocationProvider` (watchPosition with high accuracy, wake lock while collecting and reacquired on visibility, keeps the best-accuracy fix per device timestamp) and `ReplayLocationProvider` (recorded tracks, for tests and desk demos).
   - `TelemetryPipeline`, `PriorityOutbox`, `Downlink`, `LocalStore`, as in architecture §7.2. None of them knows which provider is active.
4. **Contract values (resolves ICD1-OP-2 as proposed).** The web client reports `sourceType = phone`, `precisionClass = consumer-gnss`, `clientInfo.platform = web`. No contract change.
5. **Server access through one port.** All server calls go through a `FieldGateway` interface. Sprint 8 ships `LoopbackFieldGateway`, a local implementation that answers per the ICD-001 rules (batch result, priority `202`, downlink) and from a recorded field fixture. Sprint 9 adds `HttpFieldGateway` on the generated `packages/api-client` (ADR-0004; no hand-written client). Views that have no contract yet (field incident list, join, participation state) use app-local view models marked provisional until ICD-004 v0.7 (OQ-065).
6. **Device storage.** IndexedDB in the app's origin, with `navigator.storage.persist()` requested. The buffer, the per-source `seq`, the priority outbox, the downlink sequence state, and cached incident data live there. One `purgeIncidentData(incidentId)` operation removes cached incident data and keeps only the participant's own unsent reports (FR-1009, FR-1010, FR-1012, NFR-606).
7. **Gaps are honest.** When the page is hidden, the provider stops and the app records nothing; on return it shows how long collection was interrupted. The server sees a gap and coverage is never invented (ADR-0018). Warm-up handling stays as ADR-0018 says until OQ-063 is decided; the app only shows a "GPS settling" indicator while accuracy is worse than the incident's low-accuracy threshold.
8. **Critical messages on iOS web.** Full-screen view until acknowledged, plus a two-tone sound once the user has enabled sound (a gesture). No vibration on iOS (feature-detected, used where available). No Web Push in this ADR: messages reach the device while the app is open (piggyback, pull, field hub) (OQ-066).
9. **Map.** MapLibre GL JS, imported only by the `map` module of `apps/field-web` (same rule as ADR-0009 for the C2). Same tile source as the C2 (OpenFreeMap, `docs/research/map-sources.md`) with a field style. DD-5 (React Native map engine) stays open.
10. **Identity.** A new public Keycloak client `field-web` (Authorization Code + PKCE, ADR-0007) with redirect URIs and web origins from a `FIELD_PUBLIC_ORIGIN` placeholder, like `c2-web`. Capabilities, never role names, gate the UI (ADR-0013).
11. **Language-neutral.** All text from `packages/i18n` in Hebrew and English, RTL and LTR (ADR-0017, NFR-1001). New field strings live in their own namespaces.
12. **Reuse path.** The core modules (pipeline, outbox, downlink, store logic) are plain TypeScript behind small platform adapters (storage, clock, location), so they can move into a shared package for the React Native app later without a rewrite. Moving them is not part of Sprint 8.

## Consequences

- Sprint 8 builds the field client on fixtures and real GPS; Sprint 9 connects it to the backend after ICD-004 v0.7 adds the user participation flows (OQ-065). The roadmap in `docs/backlog/epics.md` §3 is updated.
- `architecture.md` gains §7.3 for `apps/field-web`.
- OQ-062 is resolved by this ADR. S1-13 (#14) stays open and is still required before the React Native app (Sprint 10 or later).
- The web client cannot keep tracking in a pocket. Exercises that use it must keep the app open; C2 will show the resulting gaps as No comms or gaps, which is correct behavior.
- A second field client adds UI work. It is limited by keeping one core and one set of contracts.

## Amendment (2026-12-07, Sprint 8 planning v1.1)

Scheduling only, no decision changed: at the Product Owner's request, `HttpFieldGateway` (rule 5) moves from Sprint 9 into Sprint 8 as milestone M2, together with ICD-004 v0.7 §1.21 (user participation for field clients). The loopback gateway stays for tests and desk demos.
