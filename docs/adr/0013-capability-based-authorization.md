# ADR-0013: Capability-Based Authorization with Global Qualifications and Incident-Scoped Appointments

| Field   | Value                                                                   |
| ------- | ----------------------------------------------------------------------- |
| Status  | **Accepted** (records a decision made in ConOps §2.3 and SRS Area 1)    |
| Date    | 2026-11-25                                                              |
| Decider | Yossi (Product Owner)                                                   |
| Related | conops §2.3, §2.4, §10 item 1; FR-105–112, FR-119, Appendix A; ADR-0007 |

## Context

Users hold several roles at once (an Incident Commander may also operate the C2), qualifications are an open list, and some authority exists only within one incident (Team Leader of Team 2). The role set will grow (vision §4), and P3 adds a permission-editing UI.

## Options

| Option                                                                 | Pros                                                                                                         | Cons                                                                                               |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| A. Check role names in code (`if user is C2Operator`)                  | Simple at first                                                                                              | Every new role or combination changes code; incident scope is awkward; does not support P3 editing |
| B. Capabilities guard actions; roles are named bundles of capabilities | New roles and combinations need configuration only; incident scope is natural; matches Appendix A of the SRS | Requires a capability catalog and evaluation logic                                                 |

## Decision

**Option B**, as approved in the ConOps and SRS:

1. Every protected action names one capability (for example `tasks.manage`). Code checks capabilities, never role names.
2. Roles are named bundles of capabilities, defined in configuration (FR-106): global role bundles, trust-level bundles, and the incident-scoped Team Leader bundle.
3. **Effective capabilities** = union of global role bundles + trust-level bundle (derived from qualifications, FR-111) + active incident-scoped appointments (FR-107, FR-112). Scope qualifiers (`E` = Exercise-only, `T` = own team) are part of the evaluation.
4. Evaluation happens server-side in every service (FR-105 AC 3), from a local read model updated by events (ADR-0007).
5. Clients receive the user's effective capabilities for the current context only to hide or disable UI actions (FR-105 AC 4); they never enforce them.

## Consequences

- A shared authorization library (capability catalog, bundle configuration, evaluator, scope qualifiers) is used by all .NET services.
- Appendix A of the SRS is the authoritative capability matrix; changes go through the SRS change process.
- A P3 permission-editing UI replaces configuration as the bundle source without changing enforcement.
