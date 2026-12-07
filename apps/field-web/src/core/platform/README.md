# core/platform

Platform adapters of the device core: the only place under `src/core` that may touch browser-only APIs
(`window`, `document`, `navigator`, `localStorage`, `indexedDB`, `Notification`, `AudioContext`, ...).
Each adapter implements a small interface that the rest of the core depends on (storage, clock, online
state, visibility, wake lock, location source), so the core runs unchanged in Node tests and can move to a
shared package later (ADR-0026 rule 12). ESLint turns the DOM-only global rules off for this folder only.
