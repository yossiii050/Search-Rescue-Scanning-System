# ADR-0016: Core Domain Data Model

| Field   | Value                                                                                                           |
| ------- | --------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted** (records a decision made in ConOps §4 and §10 item 4, and SRS Areas 2, 4, 6)                       |
| Date    | 2026-11-25                                                                                                      |
| Decider | Yossi (Product Owner)                                                                                           |
| Related | conops §4.1–4.8, §7, §10; FR-205, FR-207, FR-208, FR-402, FR-602, FR-615; NFR-403, NFR-1103; ADR-0002, ADR-0006 |

## Context

The ConOps fixed the core concepts with extension points for P3 (automatic task generation, vehicle line coverage, polygon search areas, terrain-aware coverage). The model must support MVP simply, without blocking those extensions.

## Options

| Option                                                                                    | Pros                                                       | Cons                                                   |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| A. Minimal MVP model (one subject, one point, area tasks only, coverage as polygons only) | Fastest                                                    | Every P3 capability breaks the model and the contracts |
| B. Model with explicit extension points as defined in the ConOps                          | MVP stays simple in behavior while contracts remain stable | Slightly more fields and types from day one            |

## Decision

**Option B**, as approved in the ConOps and SRS:

| Concept         | Model                                                                                                                                                                                              | Owner (ADR-0002)                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Incident        | Name, type (open catalog), sensitivity, mode (Exercise/Real, immutable), state (Open/Closed) with sub-status (Demobilizing), settings (thresholds, intervals, default sweep width)                 | `operations`                                    |
| Subject         | 1..N per incident; non-sensitive fields in `operations`; sensitive fields (background, contacts) in `subject-vault`, joined by subject ID                                                          | `operations`, `subject-vault`                   |
| Reference point | Type (open catalog: IPP, PLS, LKP, ...), location, time, source, confidence; exactly one primary per incident                                                                                      | `operations`                                    |
| Search area     | MVP: circle (primary reference point + radius). Stored as a typed geometry so polygons and sectors can replace it (FR-207 AC 4)                                                                    | `operations`                                    |
| Task            | Type (open catalog), optional GeoJSON geometry (area, line, point, or none), sweep width, instructions, lifecycle; 1..N assignments                                                                | `operations`                                    |
| Participation   | One user (or simulated source) in one incident; state machine (FR-307); overlay statuses separate                                                                                                  | `operations` (state), `telemetry` (comm status) |
| Location report | Canonical contract (ADR-0011): source type, precision class, device and receive times, optional altitude fields                                                                                    | `telemetry`                                     |
| Coverage item   | Type (Area / Line), depth (Thorough / Shallow), quality (normal / low accuracy), geometry, attribution (participation, team, task, time span, source type), optional elevation attributes (FR-615) | `coverage`                                      |

All catalogs are string codes validated at runtime (NFR-1103).

## Consequences

- Contracts carry the extension fields from v1, even when MVP leaves them empty or uses one value.
- Contract tests verify the non-MVP shapes (FR-402 AC 2, FR-602 AC 2, NFR-403 AC 1).
- Sensitive subject data never enters `operations` storage (FR-1006).
