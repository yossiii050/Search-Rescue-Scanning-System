# ADR-0027: Coverage Warm-up Fix Filter

| Field   | Value |
| ------- | ----- |
| Status  | **Proposed** (S9-10 draft, 2026-12-10). Pending the iPhone Run 3 data (S9-09) and the Product Owner's acceptance; only the Product Owner accepts. Would amend ADR-0018 rules 2 and 8; every other rule of ADR-0018 and ADR-0020 stays unchanged. |
| Date    | 2026-12-10 |
| Decider | Yossi (Product Owner) |
| Related | OQ-063, OQ-130, OQ-133, OQ-179; `docs/backlog/sprint-09.md` §3 D5, D6, §4.2 S9-09, S9-10; ADR-0011, ADR-0018, ADR-0020, ADR-0026 rule 7; ICD-001 §2, ICD-002 §4.2, ICD-004 §1.6, §2.2; FR-512, FR-603, FR-605, FR-606, FR-607, FR-611; NFR-402; [findings](../research/2026-12-searcher-web-prototype-findings.md) (run 1, Run 2) |

## Context

- **The problem (OQ-063).** When a phone starts collecting, its first fixes are coarse and displaced. ADR-0018 rule 2 counts every fix up to the rejection threshold (`rejectionAccuracyM`, default 50 m, ICD-004 §1.6) as coverage, so a GPS warm-up adds coverage for ground that was not walked.
- **What was measured.** All numbers below come from the [searcher web prototype findings](../research/2026-12-searcher-web-prototype-findings.md), coverage lab run 1 (restated as Run 2 by S8-08). That is one 65 s foreground walk on one iPhone (iOS 18.7, installed PWA), in the open. It was one start of collection, **not a cold start**, and it had **no standing-still session**:

  | Measured item | Value | Source (findings section) |
  | --- | --- | --- |
  | Fix rate | 1 fix per second by device time (median 1.0 s) | Coverage lab, run 1 |
  | Warm-up length | The first 8 fixes (7 s) | Coverage lab, run 1; Run 2 table |
  | Warm-up accuracy | 16 to 21 m reported; positions up to about 28 m off | Coverage lab, run 1; Run 2 table |
  | Settling point | Accuracy reached 10 m at fix 9 | Coverage lab, run 1 |
  | Accuracy after warm-up | 3.0 to 6.5 m. It is a filtered estimate: for example 4.7 m was repeated for 15 fixes | Coverage lab, run 1 |
  | Area added by the warm-up | About 580 m² in a replay of the first 30 fixes (W = 20 m), out of 1 788 m² nominal for the whole walk | Coverage lab, run 1 |
  | Over-foot-speed segments | 6 of 67, all in the warm-up; none during steady walking | Coverage lab, run 1 |
  | Break while the page was hidden | 0 fixes in 34 s, a 36.1 s gap in device time; fixes resumed on return | Results table; Run 2 table |
  | Delivery | Bursty (silences up to 7.6 s), but device timestamps stayed regular | Coverage lab, run 1 |

  The spike analysis (`spikes/searcher-web-prototype/lab.js`, `settledAccuracyM: 10`) defines "settled" as the first fix at or better than 10 m. That is where the 8-fix, 7 s warm-up figure comes from.

- **Why a pure accuracy threshold is not enough.** The default low-accuracy threshold is 20 m (NFR-402, ICD-004 §2.2), and `telemetry` applies it at ingestion. So warm-up fixes reported at 16 to 20 m are not flagged `lowAccuracy`, and they count as **normal** coverage. Only the fixes above 20 m become `low-accuracy`. To remove those fixes with a threshold alone, the incident would need a rejection threshold near 15 m for its whole duration. That would also reject honest fixes from searchers under tree cover or among buildings.
- **Constraints (sprint-09 D5).** The decision is taken in `coverage` only (ADR-0018), and it uses accuracy and the time since the start or since the last gap. There is no contract change. ICD-001 `LocationReport` has no warm-up marker (OQ-133), and the web client sends every fix unchanged (ADR-0026 rule 7).
- **ADR-0011.** The rule must not know the source type (phone, simulator, hardware). Accuracy and device time are available from every source.
- **ADR-0018 rule 9 and FR-607.** The result must stay a pure function of the point set, the windows and the settings. It must not depend on arrival order.
- **D6 / OQ-130.** On the client, "GPS accuracy" stays a warning: Start scan is allowed while "GPS settling", so that a searcher under tree cover is not stuck. A server-side rule is what keeps that choice safe for coverage.
- **SRS.** FR-605 says the system "shall count coverage from reports whose accuracy is between the low-accuracy and rejection thresholds". Excluding warm-up fixes in that band contradicts FR-605 as written (see Decision, rule 7, and OQ-179).

## Options

| Option | Pros | Cons |
| ------ | ---- | ---- |
| A. **Settling period in `coverage`: exclude unsettled fixes.** Each collection window, and each resumption after a break in the reports, opens a settling period. It ends at the first fix at or better than a settled accuracy, or after a maximum time. Fixes before that end add no coverage (`excluded-accuracy`). | Removes the measured warm-up area (Run 2: the 8 fixes before 10 m). Steady fixes are untouched, so tree cover is never blocked (the time cap). Same rule for every source (ADR-0011). No contract change: it uses an existing status. Order-independent. | Contradicts FR-605 for warm-up fixes between 20 and 50 m, so it needs a Product Owner SRS amendment (OQ-179). Two to three new service parameters. A good fix that arrives inside the period still counts, by design. |
| B. **Settling period in `coverage`: demote unsettled fixes to `low-accuracy`.** Same period as A, but the fixes count as low-accuracy instead of being excluded. | No SRS change: it is still counted and still distinct (FR-605). Shows the warm-up as uncertain on the map. | The unwalked area still counts in coverage % (FR-605 AC 2). It also demotes fixes that are better than the low-accuracy threshold (16 to 20 m), which stretches FR-512's definition. It does not solve OQ-063, it only labels it. |
| C. **Stricter global thresholds** (for example rejection 15 m). | No new rule. Configurable today per incident (ICD-004 §1.6). | Applies to the whole incident, so it rejects honest fixes under tree cover all day. Run 2 shows warm-up fixes of 16 to 21 m, which overlaps what a settled phone may report in poor sky view. A blunt tool. |
| D. **Client-side filtering** (the client holds back or drops fixes until accuracy settles). | The server stays unchanged. | Every source would need the same logic, which couples the rule to clients (ADR-0011). Dropped fixes are lost, but FR-603 needs excluded reports "stored and flagged" (FR-603 AC 3, FR-611). Hidden data contradicts ADR-0026 rule 7 ("gaps are honest"). Sprint-09 D5 and the OQ-133 interim rule it out. |
| E. **Contract change** (a `warmUp` or `settling` flag on `LocationReport`, ICD-001). | Explicit. A device with better knowledge (for example a GNSS fix-type) could mark it. | A contract change. It is not needed, because `coverage` can derive the same thing from accuracy and device time. It moves source-specific judgement into every client. D5 says no contract change. It can be added later as an additive input if a hardware source needs it (revisit trigger). |
| F. **Keep ADR-0018 unchanged.** | No work. | The measured warm-up adds about 580 m² of unwalked ground per start in Run 2. Coverage overstates the search. That is the opposite of the system's honesty goal (vision C-2, FR-606 intent). |

## Decision

**Option A** (proposed). If the Product Owner does not amend FR-605 (OQ-179), the fallback is **Option B** with the same period rules 1 to 4 and 6.

Parameters marked † are **to be set from Run 3** (see "Data needed from Run 3"). The defaults below are proposals derived from Run 2 only.

**Settling period** (per participation, on the points ordered as in ADR-0018 rule 2)

1. **Start.** A settling period starts at a point P inside a collection window (not `outside-window`) when:
   - (a) P is the first point of its collection window; or
   - (b) the device-time interval from the previous point of the same window to P is longer than `settlingResumeSec`†. The previous point counts whatever its status.

   Proposed default for `settlingResumeSec`: **15 s**. Run 2 had regular 1 s device timestamps while visible, and a 36.1 s gap after the page was hidden. 15 s is well above the first and below the second. Statuses are not used here, so the start does not depend on the settling outcome (no circularity).
2. **End.** The period ends at the first point Q, at or after its start, with `horizontalAccuracyM ≤ settledAccuracyM`†. Q itself is settled. If no such point exists, the period ends at the start's device time plus `settlingMaxSec`†.
   - Proposed default for `settledAccuracyM`: **10 m**. In Run 2 accuracy reached 10 m at fix 9 and stayed at 3 to 6.5 m. 10 m is also the spike's `settledAccuracyM`.
   - Proposed default for `settlingMaxSec`: **30 s**. That is about 4 times the 7 s measured warm-up. It is a cap so that a phone that never reaches 10 m (tree cover, buildings) falls back to ADR-0018 unchanged.
3. **Status.** A point inside a settling period (from its start up to, but not including, its end point Q, or up to the cap) gets the status `excluded-accuracy` when its accuracy is worse than `settledAccuracyM`. Otherwise rule 2 of ADR-0018 applies as today. A point inside the period that is at or better than `settledAccuracyM` is by definition Q, so it is never excluded. This check runs together with the existing accuracy check of ADR-0018 rule 2, before rule 3 (impossible jump). Rules 3 and 4 and ADR-0020 then see only the kept points. Excluded points stay stored and appear flagged in the raw-track view (FR-603 AC 3, FR-611).
4. **Status catalog.** The status is the existing `excluded-accuracy` (ICD-002 §4.2, open catalog). No new value is added, so there is no contract change. The raw-track view therefore does not distinguish "excluded during settling" from "worse than the rejection threshold". A distinct value (`excluded-settling`) would be an additive ICD-002 change and is not proposed (revisit trigger).
5. **Parameters.** `settledAccuracyM`, `settlingMaxSec` and `settlingResumeSec` are `coverage` service configuration, like `bucketSeconds` (ADR-0018 rule 6). They are not incident coverage settings (ICD-004 §1.6), because those would be a contract change. A change of their values applies to buckets recomputed after the change. Making them per-incident settings would be an additive ICD-004 change and a separate decision.
6. **Dirty range (amends ADR-0018 rule 8).** A new point at time `t` also marks dirty every bucket from `t` to `t + settlingResumeSec + settlingMaxSec`. A late point can end a later settling period earlier, or remove a period start (rule 1b) that lies at most `settlingResumeSec` after it, and a period lasts at most `settlingMaxSec`. Rule 9 (order independence) holds: rules 1 to 3 are functions of the point set, the windows and the configuration only. The FR-607 shuffled-arrival property tests must cover settling periods.
7. **SRS.** Rule 3 excludes warm-up fixes whose accuracy lies between the low-accuracy and rejection thresholds. FR-605 says those count. So **accepting Option A requires the Product Owner to amend FR-605**, for example: "…except reports inside a settling period (ADR-0027)". This ADR does not change the SRS (AGENTS.md rule 1). The question is recorded as OQ-179. Until then ADR-0018 applies unchanged.

## Consequences

- **Engine.** In `services/coverage/src/Sar.Coverage.Engine/TrackAnalyzer.cs`, today's accuracy check (`HorizontalAccuracyM > RejectionAccuracyM` gives `ExcludedAccuracy`) gains the settling-period check of rules 1 to 3. The three parameters become engine options. The `coverage` worker's dirty-bucket marking follows rule 6. No storage schema, event or API change is needed.
- **Tests** (when implemented, a separate task after acceptance):
  - The 8 Run 2-like warm-up fixes at 16 to 21 m followed by 4 m fixes produce no coverage before the first ≤ 10 m fix.
  - A track that never reaches 10 m produces ADR-0018 coverage from `settlingMaxSec` on.
  - A 36 s break starts a new period; a 5 s break does not.
  - Simulator and sub-meter sources are unaffected: their first fix is already settled.
  - Shuffled-arrival property tests still pass.
- **Run 2 effect (estimate).** With the proposed defaults, the 8 warm-up fixes of Run 2 would be excluded. That removes the warm-up share of the 1 788 m² nominal area (about 580 m² in the replay). This is not re-measured here.
- **Field web (D6, OQ-130).** No change. The client keeps "GPS settling" while accuracy is worse than `lowAccuracyThresholdM` (20 m, ADR-0026 rule 7), and Start scan stays allowed. The client indicator (20 m) and the server's settled accuracy (10 m) differ, so the client can show "settled" while the server still excludes fixes for a few seconds. Whether to align them is a field-web follow-up after Run 3, not part of this decision.
- **Contracts.** None changed (ICD-001, ICD-002, ICD-004 unchanged; D5).
- **Revisit triggers:**
  - Run 3 or later runs show that settled phones commonly report more than `settledAccuracyM`, so the cap is hit routinely.
  - A hardware source reports a fix type that marks warm-up better than accuracy (then consider Option E as an additive input).
  - Operators need to tell settling exclusions apart from rejections in the raw-track view (rule 4).

## Data needed from Run 3

Run 3 (S9-09) has **not** happened yet. Every parameter above is a proposal from Run 2 only. The checklist is [docs/research/2026-12-iphone-run-3-checklist-he.md](../research/2026-12-iphone-run-3-checklist-he.md) (on branch `sprint-09/copilot/s9-09` until it is merged). Its sections 1 ("GPS בהתחלה קרה (cold start)") and 2 ("עמידה במקום 2 דקות (נתוני OQ-063)") are the OQ-063 inputs.

| Parameter or claim | Proposed default (Run 2 basis) | Measurement that sets it | Checklist section |
| --- | --- | --- | --- |
| `settledAccuracyM` | 10 m (accuracy reached 10 m at fix 9; spike `settledAccuracyM`) | Typical reported accuracy after 30 s standing still (lowest, highest, typical). It must be at or above the typical settled value, otherwise periods end only by the cap | §2 "לרשום": reported accuracy low, high, typical |
| Is reported accuracy trustworthy enough to end the period? | Assumed yes (accuracy is a filtered estimate) | Farthest fix from the true point while standing still, compared with the reported accuracy | §2: farthest point distance on the map |
| `settlingMaxSec` | 30 s (about 4 × the 7 s warm-up) | Seconds from app open to the first fix and to accuracy ≤ 10 m after a real cold start (airplane mode 30 s) | §1 "לרשום": seconds to first fix, seconds to ≤ 10 m |
| Exclude rather than demote (Option A versus B) | Exclude (warm-up fixes up to about 28 m off) | How far the C2 marker was from the true position during "settling", against W/2 = 10 m (default W = 20 m) | §1: marker offset in metres; C2 screenshot at second 10 |
| Warm-up accuracy sequence (confirms the rule shape) | 16 to 21 m for 8 fixes | The first accuracy values in order (for example 21, 19, 18, …) | §1: first accuracies list |
| Does standing still create coverage of unwalked ground after settling? | Not covered by this ADR | Coverage area and `low-accuracy` coverage created while standing still | §2: coverage area and `low-accuracy` |
| `settlingResumeSec` and settling after a break | 15 s; resumption assumed to need settling | Seconds until fixes return after a 5-minute lock. **Also needed, not in the checklist:** the accuracy values of the first fixes after the return | §3 "לרשום": seconds until fixes returned (add the accuracies if possible) |
| Behaviour under tree cover or among buildings (cap hit rate) | Cap at 30 s | Not in Run 3 (findings follow-up 6, "walk among buildings") | None; a later run |

When the Run 3 results are recorded in the findings, the defaults above are replaced by the measured values, or confirmed, before the Product Owner decides. The proposal stays **Proposed** until then.

### Status of the data (S10-09, 2026-12-26)

Run 3 (S10-08, #355) has not taken place, so **no Run 3 value is available**. Every parameter of the table above is **missing** its measurement: `settledAccuracyM`, the trust in the reported accuracy, `settlingMaxSec`, the choice between exclusion and demotion, the warm-up accuracy sequence, the coverage created while standing still, `settlingResumeSec`, and the cap hit rate under cover. The defaults remain estimates from Run 2.

The Product Owner delegated the running of Sprint 10 on 2026-12-26. That delegation is not used to accept this ADR: acceptance needs the measurements, and Option A also needs FR-605 narrowed (OQ-179). The status stays **Proposed** and no code is written.
