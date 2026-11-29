# ADR-0010: Mobile Framework: React Native with Expo (Development Builds)

| Field   | Value                                                                                                                                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted** (amended 2026-11-25: spike fallback, §6)                                                                                                                                                                 |
| Date    | 2026-11-25                                                                                                                                                                                                            |
| Decider | Yossi (Product Owner)                                                                                                                                                                                                 |
| Related | ADR-0004, ADR-0005, ADR-0008, ADR-0011, ADR-0012; vision CON-1, CON-4, CON-5, CON-6, A-5, A-6, R-2, R-3; FR-304, FR-505, FR-508, FR-515, FR-1008–1012; NFR-301, NFR-303, NFR-501, NFR-502, NFR-606, NFR-905, NFR-1001 |

## Context

- Android and iOS from an early stage (CON-4). Full iPhone support is mandatory; development may start on Android, with limited early iPhone demos.
- No Mac (CON-5). iOS signing with a free Apple ID only (CON-6).
- Reference devices (SRS §5): the Product Owner's **iPhone 16 Plus** and a mid-range Android phone. NFR-501 (battery) and NFR-502 (4 h background continuity) are measured on both.
- Reliable background location (A-5, R-2), durable on-device buffer and priority-event store (FR-505, NFR-301, NFR-303), RTL (NFR-1001), SignalR client (ADR-0005).
- The C2 is React + TypeScript (ADR-0008).

**Finding (2026-11-25):** a free Apple account provides development signing only; ad hoc and App Store signing need a paid membership. Expo's cloud service (EAS Build) requires an Apple Developer account for iOS device builds. Therefore EAS cannot produce iPhone builds under CON-6. The remaining path is the one in vision A-6: build an unsigned IPA on a macOS CI runner, then sign and install it with a free Apple ID through a Windows sideloading tool (7-day validity). This constraint applies to every framework option.

## Options

| Option                                             | Pros                                                                                                                                                                                                                                                                                                                                                                                   | Cons                                                                                                                                                                                                                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. React Native + Expo (development builds)        | Shares TypeScript with the C2 (generated contracts, i18n resources, domain logic); official SignalR JS client; background location through expo-location + TaskManager on Android and iOS; SQLite for the buffer; expected (to be verified) that a development client installed once on the iPhone receives JS updates over the LAN from Windows without rebuilding, which reduces R-3 | Known background-location limitations (on Android, the expo-location background task does not survive swipe-to-kill); a custom native module may be needed, and its Swift code compiles only in CI; the leading commercial location plugin needs a paid Android release licence |
| B. Flutter                                         | Rich UI and performance; good Codemagic support                                                                                                                                                                                                                                                                                                                                        | Dart, no code sharing with the C2; community SignalR client; hot reload on a physical iPhone requires a Mac, so every change means a CI build and re-sideload; leading background-location plugin is paid (A-5)                                                                 |
| C. Native (Kotlin + Swift) or Kotlin Multiplatform | Full control and maximum background reliability                                                                                                                                                                                                                                                                                                                                        | Two codebases for a solo developer; Swift development without a Mac (no Xcode, no debugger) is impractical; effectively conflicts with CON-1 and CON-5                                                                                                                          |

.NET MAUI was excluded earlier (vision A-6, R-3).

## Decision

**Option A: React Native with Expo, using development builds** (not Expo Go, which does not support background execution on iOS).

1. **Language:** TypeScript in strict mode, sharing packages with the C2 through the monorepo (ADR-0012): generated API clients, contract types, i18n resources, and pure domain logic.
2. **Location behind an internal interface** (`LocationProvider`, ADR-0011). The initial implementation uses expo-location with TaskManager (Android foreground service; iOS `location` background mode). It can be replaced by a custom Expo native module without changes elsewhere in the app.
3. **On-device storage:** SQLite in app-private storage for the telemetry buffer, the priority-event outbox, the downlink sequence state, and cached incident data, so purges (FR-1008–1012) are single, testable operations (NFR-606).
4. **Builds:**
   - Android: built in CI (Linux runner) and locally; installed directly on test devices.
   - iOS: unsigned build on a macOS CI runner (ADR-0012), then signed and installed on the iPhone 16 Plus with a free Apple ID through a Windows sideloading tool. EAS Build is not used for iOS device builds while CON-6 applies.
5. **Early validation spike** (Sprint 1, may be delegated to an external developer or AI agent): a minimal throwaway app that confirms (a) the iOS build-and-sideload path on the iPhone 16 Plus (vision A-6), (b) JS updates over LAN to the development client, and (c) 4 hours of background location on both reference devices without gaps longer than the gap threshold (NFR-502, vision A-5). Exit criteria are defined in the backlog task.
6. **Fallback (Product Owner decision, 2026-11-25):**
   - If the iOS part of the spike fails, development continues on **Android only** until the mobile sprint. Before the mobile sprint, the Product Owner will arrange **a Mac and a paid Apple Developer account**. This requires revising vision CON-5 and CON-6 at that time; they remain in force until then.
   - If background continuity fails on either platform, the location implementation moves to a custom native module (Expo Modules API) behind `LocationProvider`.
   - Full iPhone support remains mandatory in every case.

## Consequences

- Shared TypeScript packages are part of the repo structure (ADR-0012).
- The mobile app follows the same conventions document as the C2 where applicable (lint, feature structure, i18n, logical CSS properties).
- iOS builds consume macOS CI minutes (ADR-0012).
- iOS app installations expire after 7 days and must be re-signed (vision CON-6); accepted for development.
- Until the mobile app exists, interim iPhone demos use a browser client, foreground only (ADR-0004).
- If a Mac and a paid account are arranged, EAS Build and local Xcode builds become available; this ADR's build section is then updated through a superseding ADR.
