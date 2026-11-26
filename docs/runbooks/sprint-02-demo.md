# Sprint 2 demo runbook (S2-20)

Demo steps 1 to 4 of [sprint-02 §4](../backlog/sprint-02.md): the live C2 fed by the real backend. All commands run from the repository root. Steps 5 to 7 (restart the gateway, stop NATS, latency) are covered by S2-22 and S2-21.

## Prerequisites

- Docker (Docker Desktop on Windows, with WSL2 running) and Node 22.
- Ports 5000 (edge gateway), 5173 (C2), 5432, 4222, 8222, 18888 free on this machine.
- Internet access in the browser: the map tiles and terrain come from the hosted sources of DD-1 (`docs/research/map-sources.md`); synthetic exercises only.

## 1. Start the stack and open an Exercise incident

```bash
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait
npm ci
node tools/demo/src/demo.mjs open
```

The first build takes several minutes. `--wait` returns when every service reports healthy. The script prints the incident id and the link of the C2, for example `http://localhost:5173/incidents/<id>`. It called the real `POST /v1/incidents` of `operations` as the Exercise Controller (D7).

## 2. Open the C2 on the incident

Open the link in Chrome. The EXERCISE banner is always visible (FR-217), the search area is drawn around the primary reference point, and the participant list is empty. The **Live** indicator in the header is the connection and stream health of the hub feed (ICD-002 §1.1).

![The C2 shows the Exercise incident with the search area and no participants](img/step-2-empty-incident.png)

## 3. Start a seeded simulator run

```bash
node tools/demo/src/demo.mjs start --count 40 --seed 1
```

The simulator creates 40 simulated participations through the `operations` API, sets them to scanning, and uploads their positions through `telemetry`. They appear in the list (marked **Simulated**) and move on the map within seconds. "Focus on the search area" centres the view. The same seed gives the same tracks.

![40 simulated searchers move inside the search area](img/step-3-simulated-searchers.png)

## 4. Pause one searcher's uplink

```bash
node tools/demo/src/demo.mjs pause 1
```

Its uploads stop (it keeps sampling and buffers the reports). After T1 (three upload intervals, 15 s with the defaults, NFR-402) its status changes to **No comms** and its marker to the orange ring; the list shows how long ago the last data arrived. After T2 (10 minutes) it becomes **Lost contact**.

![Searcher 1 shows No comms 30 seconds after the pause](img/step-4-paused-no-comms.png)

```bash
node tools/demo/src/demo.mjs resume 1
```

The buffered reports upload in order and the status clears.

![After the resume the status is back to normal](img/step-4-resumed-ok.png)

## Stop

```bash
node tools/demo/src/demo.mjs stop                                    # checks out the participations
docker compose -f deploy/compose/compose.yaml --profile full down    # add --volumes to drop the data
```

## Troubleshooting

| Symptom                                           | Check                                                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `docker compose` cannot connect to the engine     | Docker Desktop is running ("Engine running"); `echo $env:DOCKER_HOST` (PowerShell) is empty.                                               |
| The header shows a connection problem             | `docker compose -f deploy/compose/compose.yaml --profile full ps`: every service healthy? Logs: `... logs edge-gateway realtime-gateway`. |
| The map is blank but the list works               | The browser cannot reach the hosted map sources (DD-1).                                                                                    |
| `open` fails with `ECONNREFUSED`                  | The stack is not up, or `SAR_EDGE_URL` is wrong (default `http://localhost:5000`).                                                          |
| Traces, logs, metrics                             | Aspire Dashboard at `http://localhost:18888`.                                                                                              |

The scripted check of the same path is `node tools/demo/src/smoke.mjs` ([tools/demo](../../tools/demo/README.md)).
