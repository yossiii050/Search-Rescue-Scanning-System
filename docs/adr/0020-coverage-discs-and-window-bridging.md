# ADR-0020: Coverage Discs for Isolated Points and Segments Across Collection Windows

| Field   | Value                                                                                                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted** (decided by the architect on the Product Owner's delegation, Sprint 4 planning, 2026-11-26). Amends ADR-0018 rules 4 and 6; every other rule of ADR-0018 is unchanged. |
| Date    | 2026-11-26                                                                                                                                                                          |
| Decider | Yossi (Product Owner), delegated to the architect                                                                                                                                   |
| Related | ADR-0018; FR-601 AC 2, FR-604 AC 1, FR-606, FR-607; OQ-023 (e), OQ-025; `docs/backlog/sprint-03.md` §4 step 5                                                                       |

## Context

- ADR-0018 rule 6 gives "a kept point with no coverable segment on either side" a disc of radius W/2. The intent was a stationary or sparse searcher. A searcher moving at vehicle speed has `over-foot-speed` segments on both sides of every kept point, so every point gets a disc; at 40 km/h with reports every 0.5 s (5.5 m apart) and W = 20 m the discs overlap into a continuous strip. This violates FR-604 AC 1 ("a segment driven at vehicle speed produces no coverage") and Sprint 3 demo step 5 (OQ-025).
- ADR-0018 rule 4 joins **consecutive kept points**. Points `outside-window` are not kept, so when a collection window closes and reopens within the gap time and gap distance, the segment between the last point before and the first point after is a coverage segment across a period that must not count (FR-601 AC 2; OQ-023 (e)).
- Both are found by the engine tests and the service-level check; the engine follows ADR-0018 literally.

## Options

| Option                                                                                                                            | Pros                                                                                     | Cons                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| A. Keep ADR-0018 as is; document the behavior                                                                                     | No change                                                                                | Violates FR-604 AC 1 and FR-601 AC 2                                                                                                       |
| B. A disc only when each neighbor segment is absent or `gap`; a segment whose ends lie in different collection windows is a `gap` | Fixes both cases; stationary and sparse searchers keep their disc; a local engine change | A searcher who stops for one report between two vehicle-speed segments gets no disc (accepted: such a point is part of a vehicle movement) |
| C. Drop discs entirely                                                                                                            | Simplest                                                                                 | A stationary searcher, or one reporting rarely, produces no coverage at all                                                                |

## Decision

**Option B.**

1. **Replaces ADR-0018 rule 6, third sentence.** A kept point produces a disc of radius W/2 (W in effect at the point's `deviceTime`) only when each of its two neighbor segments is either absent or flagged `gap`. A neighbor segment flagged `over-foot-speed` suppresses the disc. A neighbor segment that is coverable (with any quality) means the point is already covered by that segment's buffer and gets no separate disc.
2. **Adds to ADR-0018 rule 4.** A segment whose two end points lie in different collection windows (any `outside-window` point between them, or a window boundary between their device times) produces no coverage and is flagged `gap`, whatever its duration and length.
3. Order independence (ADR-0018 rule 9) is unchanged: both rules are functions of the point set, the settings history, and the windows. The dirty range of rule 8 already covers a point's two neighbor segments.
4. The raw-track view shows the new `gap` segments with the existing `gap` status (ICD-002 §4.2); no contract change.

## Consequences

- Engine change in `services/coverage` (task S4-00), with new tests: a 40 km/h track produces no coverage; a stationary searcher and a sparse searcher still get discs; a window that closes and reopens within the gap time produces no coverage across the closed period. The FR-607 property tests must still pass.
- Existing coverage of running incidents changes on recomputation only for the affected buckets; items keep their ids (ADR-0018 rule 7). Sprint 3 data is synthetic, so no migration is needed.
- ADR-0018 status line notes the amendment.
