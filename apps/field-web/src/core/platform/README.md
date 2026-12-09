# core/platform

Platform adapters of the device core: the only place under `src/core` that may touch browser-only APIs
(`window`, `document`, `navigator`, `localStorage`, `indexedDB`, `Notification`, `AudioContext`, ...).
Each adapter implements a small interface that the rest of the core depends on (storage, clock, online
state, visibility, wake lock, location source), so the core runs unchanged in Node tests and can move to a
shared package later (ADR-0026 rule 12). ESLint turns the DOM-only global rules off for this folder only.

The browser adapters (S8-03): `signals.ts` (online, visibility), `wake-lock.ts` (Screen Wake Lock, reacquired by
the location provider on return), `browser-device.ts` (the readiness inputs: permission, wake lock, display mode,
battery, test tone; and `navigator.geolocation` for `BrowserGeolocationProvider`). Each has an in-memory
counterpart for tests (`createSettableSignal`, `createMemoryWakeLock`, `createMemoryDevice`).
