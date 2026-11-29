# ADR-0001: Backend Runtime: .NET 10 LTS

| Field   | Value                              |
| ------- | ---------------------------------- |
| Status  | **Accepted**                       |
| Date    | 2026-11-25                         |
| Decider | Yossi (Product Owner)              |
| Related | vision CON-3, vision §8.3, NFR-601 |

## Context

The project instructions stated an initial preference for a **.NET 8** backend. The vision (CON-3) requires only ".NET".

.NET 8 (LTS) and .NET 9 (STS) reached end of support on **2026-11-10**. After that date they receive no security patches. .NET 10 is the current LTS release (released 2025-11-11, supported until 2028-11-14). .NET 11 (STS, released 2026-11-10) is supported for 24 months.

Starting new development on an unsupported runtime contradicts "security from day one" (vision §8.1) and NFR-601/602.

## Options

| Option         | Pros                                                                          | Cons                                                              |
| -------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| A. .NET 8      | Matches the original preference                                               | Out of support since 2026-11-10; no security patches              |
| B. .NET 10 LTS | Supported until Nov 2028; LTS; mature ecosystem (EF Core 10, ASP.NET Core 10) | None significant                                                  |
| C. .NET 11 STS | Newest features                                                               | STS; shorter lifecycle relative to its release; libraries may lag |

## Decision

**Option B: all backend services, the simulator, and shared .NET libraries target .NET 10 (LTS).**

## Consequences

- All .NET projects use `net10.0` as the target framework. The SDK version is pinned in `global.json`.
- Container base images use the official .NET 10 images.
- Upgrade to the next LTS (.NET 12, expected Nov 2027) is planned as a backlog item before .NET 10 end of support (Nov 2028).
- The project instructions must be updated from ".NET 8" to ".NET 10" by the Product Owner.
