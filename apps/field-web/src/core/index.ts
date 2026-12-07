/**
 * Public API of the device core (ADR-0026 rule 12): the only file (with `core/react.ts`, the hooks) that
 * features, ui, map, and the app shell may import from `src/core`. The architecture tests enforce it
 * (docs/conventions/field-web.md).
 *
 * The core is plain TypeScript: no React, no DOM-only globals outside `core/platform`. S8-02 replaces this
 * placeholder with the stores (session, participation, collection, link, outbox, downlink, map data), the
 * commands, and the `FieldGateway`; the store shapes stay stable after the gate.
 */
export const CORE_API_STATUS = 'placeholder' as const;
