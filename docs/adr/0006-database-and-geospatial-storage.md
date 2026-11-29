# ADR-0006: Database and Geospatial Storage: PostgreSQL + PostGIS, NetTopologySuite for Computation

| Field   | Value                                                                                                                      |
| ------- | -------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted**                                                                                                               |
| Date    | 2026-11-25                                                                                                                 |
| Decider | Yossi (Product Owner)                                                                                                      |
| Related | ADR-0002, ADR-0004; vision CON-2; FR-506, FR-601–608, FR-615, FR-904, FR-1006; NFR-202, NFR-203, NFR-403, NFR-801, NFR-804 |

## Context

- Each service owns its database (ADR-0002).
- Telemetry volume at growth targets (500 participants, 10 incidents, 7-day incidents; NFR-202, NFR-203) reaches millions of points.
- Coverage requires geometric operations: buffer, union, intersection, area (FR-601–608), with metric accuracy (FR-601 AC 3: L × W within 1%).
- The event log must be append-only (FR-904); sensitive subject data must be separated (FR-1006).
- Backup and restore (NFR-804); zero budget and self-hosting (CON-2).

## Options

| Option                                                                       | Pros                                                                                                                                                                                                       | Cons                                                                                                                                    |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| A. PostgreSQL + PostGIS for all services                                     | One technology; PostGIS is the GIS standard; NetTopologySuite + EF Core (Npgsql) well supported in .NET; native time partitioning for telemetry; fully open source; table-level GRANTs enforce append-only | Very high volumes require partition and retention design (sufficient for NFR-202)                                                       |
| B. PostgreSQL + PostGIS, plus a dedicated time-series database for telemetry | Built for very large telemetry volumes                                                                                                                                                                     | Another technology to operate and learn, without a proven need; some TimescaleDB features are not under Apache 2.0                      |
| C. SQL Server                                                                | Familiar; built-in spatial types                                                                                                                                                                           | Express limited to 10 GB per database; paid production licensing as the project grows (CON-2); weaker spatial capabilities than PostGIS |

## Decision

**Option A.**

1. **Engine:** PostgreSQL with the PostGIS extension, one database per service (`identity`, `operations`, `telemetry`, `coverage`, `subject-vault`), each with its own credentials. In local and dev environments, databases share one PostgreSQL container. `subject-vault` always uses separate credentials and may move to a separate instance.
2. **Geometric computation** (coverage, validation of task areas) runs in .NET with **NetTopologySuite**, in a **per-incident local metric projection** (initially the UTM zone of the primary reference point). This is deterministic and unit-testable. PostGIS is used for storage, spatial indexes, and spatial queries.
3. **Spatial conventions:**
   - Stored geometries use WGS 84 (EPSG:4326), the same as the contracts (ADR-0004).
   - Altitude is stored as reported by the source, with a vertical-datum field, so that terrain-aware coverage and high-precision sources need no schema change (FR-615, NFR-403).
4. **Telemetry storage:** a time-partitioned table; a unique index on `(sourceId, seq)` enforces deduplication (FR-506); device time and server receive time are both stored.
5. **Append-only enforcement:** the event log and audit tables are written by an application role that has `INSERT` and `SELECT` but no `UPDATE` or `DELETE` (FR-904, FR-115).
6. **Hot state** (latest position, communication status) is kept in service memory and rebuilt from the database on restart. No separate cache server.
7. **Schema migrations:** EF Core migrations per service, applied on deployment.

## Consequences

- One PostgreSQL + PostGIS container in Docker Compose from Sprint 1.
- Knowledge prerequisite: PostGIS and NetTopologySuite basics, coordinate reference systems and projections.
- Coverage unit tests run without a database.
- A time-series extension can be added later if load tests (NFR-202) show a need, behind the `telemetry` service boundary.
- Backup and restore (NFR-804) use standard PostgreSQL tooling.
