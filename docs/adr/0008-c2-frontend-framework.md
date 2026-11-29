# ADR-0008: C2 Frontend Framework: React + TypeScript

| Field   | Value                                                                                                    |
| ------- | -------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted**                                                                                             |
| Date    | 2026-11-25                                                                                               |
| Decider | Yossi (Product Owner)                                                                                    |
| Related | ADR-0004, ADR-0005, ADR-0009; vision C-1, G-5, §7; FR-7xx; NFR-106, NFR-107, NFR-904, NFR-1001, NFR-1002 |

## Context

- The C2 user experience is a primary differentiator (vision §7): a cinematic, dark, 3D interface with animated slide-in panels (C-1, G-5).
- The 3D map and its data layers are the core of the C2 (ADR-0009: MapLibre GL JS + deck.gl).
- Hebrew and English with runtime language switching and RTL (NFR-1001); all display text from translation resources (NFR-1002).
- TypeScript clients are generated from OpenAPI/AsyncAPI contracts (ADR-0004); the official SignalR JavaScript client is used (ADR-0005).
- Code is written mostly by AI agents from small, self-contained tasks, so a predictable structure matters.
- The Product Owner has Angular experience.

## Options

| Option                       | Pros                                                                                                                                                                                                                     | Cons                                                                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. React + TypeScript (Vite) | First-class integration with deck.gl and react-map-gl (MapLibre); largest ecosystem for animation and cinematic UI; simple runtime i18n with RTL (i18next); TypeScript code can be shared with a React Native mobile app | Less built-in structure: conventions must be written and enforced by lint                                                                                         |
| B. Angular                   | Familiar to the Product Owner; strong built-in structure (DI, Signals), good for AI agents; RTL via CDK                                                                                                                  | Built-in i18n produces one build per locale, so runtime switching needs a third-party library; no official deck.gl/MapLibre wrappers; no code sharing with mobile |
| C. Blazor WebAssembly        | C# across the system; shared contracts with the backend                                                                                                                                                                  | The whole map goes through JS interop, which hurts performance (NFR-106, NFR-107) and complicates code; large initial download; weak ecosystem for cinematic UI   |

## Decision

**Option A: React + TypeScript, built with Vite.**

1. **Language:** TypeScript in strict mode.
2. **Map integration:** react-map-gl (MapLibre) and deck.gl's React bindings, isolated in the `map-rendering` module (ADR-0009).
3. **Internationalization:** i18next with runtime language switching. Layout direction (`dir`) follows the active language; components use CSS logical properties (`margin-inline-start`, not `margin-left`) so that RTL works without duplicate styles.
4. **API clients:** generated from `contracts/` (ADR-0004). Hand-written HTTP calls to backend endpoints are not allowed.
5. **Written conventions** in `docs/` and enforced by lint and architecture checks in CI:
   - feature-based folder structure, with each feature exposing a public index;
   - a clear split between server state (fetched and cached data) and local UI state;
   - no feature imports another feature's internals;
   - only `map-rendering` imports MapLibre or deck.gl.
6. **Testing:** unit and component tests are part of the Definition of Done. End-to-end tests are introduced when the first full C2 flow exists.
7. Specific supporting libraries (state management, component library, animation, test runner) are chosen in the first C2 sprint as implementation details, recorded in the conventions document. Any of them that affects contracts or module boundaries gets its own ADR.

## Consequences

- The C2 web app is a static single-page application served by the edge gateway (or a static file container).
- The conventions document is a Sprint 1 prerequisite for C2 tasks.
- A React Native mobile app could share TypeScript packages (generated contracts, i18n resources, domain logic) with the C2. This is weighed in the mobile framework ADR.
- Assumption: the Product Owner can review React code produced by agents. If this proves costly, it is raised as a risk.
