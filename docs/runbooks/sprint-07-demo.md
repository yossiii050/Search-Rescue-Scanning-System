# Sprint 7 demo runbook (alerts and priority channel)

Status: the scenario and the simulator are ready; the Compose run of this runbook has **not** been done (Docker was not available in the session that wrote it, S7-11).

## Start

1. `docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait`.
2. Two browsers: one as Incident Commander, one as C2 Operator. Open an Exercise incident.
3. `node tools/demo/src/demo.mjs scenario tools/demo/scenarios/sprint-07.json` (opens an Exercise incident and starts the run; `--last` reuses the last opened incident) (12 simulated searchers; searcher 1 is "Cmdr Dana" with the `incident-commander` appointment; searcher 4 is "Noam"). Create teams Alpha and Bravo and put Noam in Alpha with a leader before the first step fires (60 s).

## Timeline of the scenario (seconds after the run starts)

| At          | What the simulator does                                          | Demo step |
| ----------- | ---------------------------------------------------------------- | --------- |
| 60          | Noam (4) sends SOS                                               | 3, 4, 5   |
| 120 to 120.6 | Searchers 5, 6, 7 send SOS within one second (three Criticals)  | 6         |
| 180         | Searcher 8 reports Subject found                                 | 7         |
| 220         | Searcher 9 reports a Critical finding                            | 8         |
| 260, 270    | Searcher 10 sends SOS, then a false-alarm cancel                 | 9         |
| 300         | Searcher 11 goes silent for 90 s (No comms, Lost contact, back)  | 10        |
| 330 to 450  | Searcher 12 drains 60% to 5%, sends Battery critical, then goes silent (Probably battery depleted) | 11 |
| 480         | Team leader 2 goes silent (Team without a leader)                | 12        |

Every simulated searcher acknowledges delivery of its downlink after 2 s and the `requiresAck` messages as read; the status of the run (`GET /v1/simulator/runs/{id}`) lists the downlink messages received per type (the "alert" copy of a Team Leader, `priority-event-resolved`, the broadcast, `Search ended`).

## Steps 13 to 16 (by hand)

13. Accept a task, report an outcome, check out a searcher: Info toasts.
14. Send a critical broadcast to Bravo from a template: recipients go from pending to delivered to acknowledged.
15. Open a second Exercise incident (second browser), then repeat an SOS there with `POST /v1/simulator/runs` and one step: the cross-incident indicator shows "1".
16. End the search: every searcher receives the "Search ended" notification and acknowledges.

## Not measured here

The p95 latencies of NFR-102 and NFR-103 are in `docs/performance/alerts-latency.md`. The API side of steps 3 to 16 is `npm run e2e:sprint7 -w @sar/e2e`. With the default T2 of 600 s, the Lost contact, Probably battery depleted, and Team without a leader Warnings of steps 10 to 12 appear about 10 minutes after the silence starts, not within the timeline above (OQ-207).
