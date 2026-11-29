# Sprint 3 Demo Runbook (S3-19)

| Field       | Value                                                                                  |
| ----------- | -------------------------------------------------------------------------------------- |
| Task        | S3-19 (#106)                                                                           |
| Demo script | [sprint-03.md](../backlog/sprint-03.md) §4                                             |
| Builds on   | [sprint-02-demo.md](sprint-02-demo.md) (prerequisites, Windows notes, troubleshooting) |
| Audience    | Product Owner or any developer starting from a clean checkout                          |
| Time        | ~5 min first Compose build, ~10 min run                                                |

What this demo shows: the C2 map displays **swept-area coverage** (the tracks of the simulated searchers widened by the sweep width), the coverage summary (search-area coverage %, low-accuracy share), the gaps layer (uncovered part of the search area), and the raw-track view with excluded reports and segments flagged. Every coverage display is marked as an **estimate** (FR-610). Path: `simulator` → `telemetry` → NATS → `coverage` → NATS → `realtime-gateway` → C2 (ADR-0018).

## 1. Prerequisites

Same as [sprint-02-demo.md](sprint-02-demo.md) §1 (Node.js 22, Docker Compose v2.30+, Chrome with hardware acceleration, internet access for map tiles; ports `5000`, `5173`, `5432`, `4222`, `8222`, `18888`, `4317` free). All commands run from the repository root. The demo script is `node tools/demo/src/demo.mjs` ([tools/demo/README.md](../../tools/demo/README.md)).

## 2. Start (demo step 1)

```bash
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait
npm ci
node tools/demo/src/demo.mjs up --count 30 --seed 1 --sweep-width 20
```

`up` opens an Exercise incident with a sweep width of 20 m and starts a seeded run of 30 searchers with the lane-sweep model (each searcher sweeps its own strip of the search area, D9). `--wait` includes the `coverage` service and its database. The command prints the C2 link; open it in Chrome (`1440×900` or larger):

```text
http://localhost:5173/incidents/<incidentId>
```

The orange **EXERCISE** banner is visible and the stream indicator shows **Live**.

## 3. Scripted steps

Run the injection commands in a second terminal while the C2 is open. Searcher numbers are the 1-based numbers of `demo.mjs status`.

| #   | Action                                                                                                                                    | Expected observation                                                                                                                                                                                                                                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2   | Watch the map for about a minute. Show the numbers with `node tools/demo/src/demo.mjs coverage`.                                          | Covered areas spread along the searchers' lanes. The **Coverage summary** panel shows the search-area coverage %, rising, with the low-accuracy share and the **Estimate** badge. Overlapping coverage does not look darker.                                     |
| 3   | In the layer legend, turn on **Uncovered part of the search area**.                                                                       | The uncovered part of the search area is drawn and shrinks as coverage grows. The layer toggles independently of **Coverage**.                                                                                                                                   |
| 4   | `node tools/demo/src/demo.mjs degrade 1 30 15`, then `node tools/demo/src/demo.mjs degrade 1 80 15`                                       | 30 m accuracy: searcher 1's new coverage appears in the **Covered with low accuracy** style and the low-accuracy share rises. 80 m: no new coverage for searcher 1.                                                                                              |
| 5a  | `node tools/demo/src/demo.mjs burst 2 40 10` and `node tools/demo/src/demo.mjs jump 3 500`                                                | No coverage is added by searcher 2 during the burst or by the jump of searcher 3.                                                                                                                                                                                |
| 5b  | Turn on **Raw tracks** in the legend (or select the searcher first), and show `node tools/demo/src/demo.mjs tracks 2` and `... tracks 3`. | The raw tracks load only now (nothing is requested while the toggle is off). Searcher 2 shows **Over-foot-speed segment**, searcher 3 shows **Excluded: impossible jump**, searcher 1 shows **Excluded: poor accuracy** reports. The legend explains the styles. |
| 6   | `node tools/demo/src/demo.mjs sweep-width 40`                                                                                             | New coverage is 40 m wide; earlier coverage keeps its width. `demo.mjs coverage` lists items by sweep width (20 and 40).                                                                                                                                         |
| 7   | `node tools/demo/src/demo.mjs pause 4`, wait 3 minutes, then `node tools/demo/src/demo.mjs resume 4`                                      | Searcher 4's status goes to **No comms** and its coverage stops growing. After the resume the buffered reports fill in the missing strip.                                                                                                                        |
| 8   | NFR-105 measurement                                                                                                                       | Pending: [docs/performance/coverage-latency.md](../performance/coverage-latency.md) is delivered by S3-18 (#105). Until it is merged, this step is not demonstrable.                                                                                             |

Language check (optional): switch to **עברית** in the header. The summary and legend switch to Hebrew and the layout flips to RTL without a reload.

## 4. Service-level check (no browser)

`npm run verify:coverage -w @sar/demo` runs demo steps 1 and 4–7 automatically (4–5 minutes) and asserts the coverage snapshot and hub messages ([tools/demo/README.md](../../tools/demo/README.md), S3-16). The smoke test: `node tools/demo/src/smoke.mjs`.

## 5. Stop

```bash
node tools/demo/src/demo.mjs stop
docker compose -f deploy/compose/compose.yaml --profile full down    # add --volumes to drop stored data
```

## 6. Troubleshooting

See [sprint-02-demo.md](sprint-02-demo.md) §4. Additionally:

| Symptom                                                      | Cause and fix                                                                                                        |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| The summary shows "Coverage is not available for this feed." | The C2 runs on a fixture without coverage (`VITE_FEED=mock`); use the live feed.                                     |
| Coverage appears in chunks, about a minute behind            | The compose `coverage` service uses one-minute buckets (`Sar__Coverage__BucketSeconds`); items are final per bucket. |
| `demo.mjs coverage` prints "gaps not computed yet"           | Gaps are published at most every 5 s; wait and repeat.                                                               |
| `No run yet`                                                 | Run `up` first; the state is in `tools/demo/.last-run.json`.                                                         |

## 7. Verification Record

**Not yet executed end to end.** This runbook was written from the merged sprint-03 tasks (S3-13 to S3-16: layers, summary, raw-track view, demo commands) and their READMEs and i18n strings, but the full run on a clean machine (S3-19 AC 1) has not been performed in this environment. The scripted steps, the C2 layer labels, and the NFR-105 step (S3-18, #105) must be confirmed by running it, and S3-17 (#104) is not delivered. Fill in this section after the run.
