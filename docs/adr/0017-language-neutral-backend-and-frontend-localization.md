# ADR-0017: Language-Neutral Backend; Frontend Localization through Translation Resources

| Field   | Value                                                                                       |
| ------- | ------------------------------------------------------------------------------------------- |
| Status  | **Accepted** (records a decision made in ConOps §3.6 and §10 item 5, and SRS NFR-1001–1003) |
| Date    | 2026-11-25                                                                                  |
| Decider | Yossi (Product Owner)                                                                       |
| Related | conops §3.6, §10 item 5; NFR-1001, NFR-1002, NFR-1003; ADR-0004, ADR-0008, ADR-0010         |

## Context

Hebrew and English from P1, with RTL and LTR layouts (NFR-1001). More languages may be added. Several clients (C2 web, mobile, future) must show consistent text.

## Options

| Option                                                                                 | Pros                                                                          | Cons                                                                                                                                 |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| A. Backend returns localized display text                                              | Clients stay thin                                                             | Every language change touches the backend; clients cannot switch language without new requests; inconsistent wording across services |
| B. Backend returns codes and data only; clients localize through translation resources | Adding a language = adding resource files; consistent text; runtime switching | Every reason code and enum needs a translation entry                                                                                 |

## Decision

**Option B**, as approved in the ConOps and SRS:

1. The backend never returns display text. Errors carry machine-readable reason codes (RFC 9457 Problem Details, ADR-0004); enums and catalogs are codes.
2. Translation resources live in the shared TypeScript package `packages/i18n`, used by both the C2 and the mobile app. A CI check fails if a code used in the contracts has no translation in every supported language.
3. Clients switch language at runtime and set layout direction from the active language; styling uses logical properties.
4. All times are stored and transmitted in UTC (RFC 3339) and displayed in local time; units are metric (NFR-1003).
5. User-entered free text (names, instructions, log entries) is stored and shown as entered, with bidirectional-text handling in the UI.

## Consequences

- Each new reason code or catalog value is a contract change plus translation entries in the same PR.
- Adding a language requires only new resource files (NFR-1002 AC 1).
