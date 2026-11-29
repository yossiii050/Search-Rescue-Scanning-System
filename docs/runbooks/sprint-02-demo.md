# Sprint 1 and Sprint 2 Demo Runbook (S2-24)

| Field        | Value                                                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Task         | S2-24 (#63, extends S1-14 #15 and S2-20 #60)                                                                                    |
| Demo scripts | [sprint-01.md](../backlog/sprint-01.md) §2 (recorded feed) and [sprint-02.md](../backlog/sprint-02.md) §4 (live feed)           |
| Audience     | Product Owner or any developer starting from a clean checkout                                                                   |
| Time         | Part 1 (Sprint 1 recorded feed): ~5 min setup, ~3 min run · Part 2 (Sprint 2 live feed): ~5 min first Compose build, ~5 min run |

This runbook covers both demos end to end from a clean checkout:

- **Part 1 — Sprint 1 Demo (Recorded Feed):** the 3D C2 web map driven by `MockFeed` from a deterministic fixture file (`@sar/fixture-gen`), with automatic time rebasing to the playback start (S2-18, ICD-002 §6). No Docker or .NET backend is needed.
- **Part 2 — Sprint 2 Demo (Live Feed):** the same C2 web map driven live by `HubFeed` through the full backend stack (`simulator` → `telemetry` → NATS JetStream → `realtime-gateway` → `edge-gateway` → C2), including searcher uplink pause/resume (`No comms`), `realtime-gateway` restart recovery, NATS 60-second outage fault isolation, and the NFR-101 latency measurement result (S2-21).

---

## 1. Prerequisites and Windows Notes

| Item                           | Used by         | Requirement                                                                                                                                                                                                       |
| ------------------------------ | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js 22                     | Part 1 & Part 2 | `node -v` must print `v22.x` (`.nvmrc`)                                                                                                                                                                           |
| Git                            | Part 1 & Part 2 | Clean clone of the repository                                                                                                                                                                                     |
| Chrome (or Chromium)           | Part 1 & Part 2 | Hardware acceleration on (`chrome://gpu` shows WebGL "Hardware accelerated")                                                                                                                                      |
| Internet access in the browser | Part 1 & Part 2 | Map vector tiles and terrain DEM come from hosted OpenFreeMap and Mapterhorn (DD-1, `docs/research/map-sources.md`; accepted for synthetic exercises only, OQ-012)                                                |
| Docker & Docker Compose v2.30+ | Part 2 only     | Needed for `--wait` with the one-shot `db-init` container. Ports `5000` (edge gateway), `5173` (C2), `5432` (PostgreSQL), `4222` & `8222` (NATS), `18888` & `4317` (Aspire Dashboard) must be free on `127.0.0.1` |

### Windows Notes

- **Docker Desktop with WSL2:** Make sure Docker Desktop is running ("Engine running") with the WSL 2 backend enabled before running Part 2.
- **`DOCKER_HOST` must be empty:** If `DOCKER_HOST` is set to a stale value, `docker compose` cannot connect to the Docker Desktop engine. In PowerShell, verify with `echo $env:DOCKER_HOST` (clear with `Remove-Item Env:DOCKER_HOST -ErrorAction SilentlyContinue`); in Git Bash, verify with `echo "$DOCKER_HOST"` (clear with `unset DOCKER_HOST`).
- **Docker Compose v2.30+:** Check `docker compose version` (`v2.30` or later, or `v5.x` in current Docker Desktop releases).

---

## 2. Part 1: Sprint 1 Demo (Recorded Feed)

What this demo shows ([sprint-01.md](../backlog/sprint-01.md) §2): a dark 3D C2 map with terrain, 40 simulated searchers moving smoothly from a contract-valid recorded feed, one searcher going silent (`No comms`), synchronized selection between map and list, camera focus actions, runtime Hebrew/RTL switching without page reload, and the NFR-106 FPS measurement report.

### 2.1 Start the recorded-feed C2

If the Docker Compose `full` profile from Part 2 is running on port 5173, stop it first (`docker compose -f deploy/compose/compose.yaml --profile full down`) or let Vite pick the next free port.

From the repository root (Linux, macOS, or Git Bash):

```bash
npm ci
npm run build -w @sar/contracts
npm run build -w @sar/fixture-gen
cp apps/c2-web/.env.example apps/c2-web/.env.local
mkdir -p apps/c2-web/public/fixtures
npx sar-fixture-gen --out apps/c2-web/public/fixtures/demo.json
npm run dev -w @sar/c2-web
```

In Windows PowerShell, replace the copy, directory, and fixture lines with:

```powershell
Copy-Item apps\c2-web\.env.example apps\c2-web\.env.local
New-Item -ItemType Directory -Force apps\c2-web\public\fixtures | Out-Null
npx sar-fixture-gen --out apps\c2-web\public\fixtures\demo.json
npm run dev -w @sar/c2-web
```

Note (S2-18, ICD-002 §6): `MockFeed` automatically rebases all fixture timestamps to the moment playback starts, so `--start-time` is no longer needed and a fixture generated earlier always displays accurate "time since last update" values.

### 2.2 Fixture options and incident URL

| Scenario                                   | Command options for `npx sar-fixture-gen`                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------- |
| Default demo (40 searchers, 30 min, Negev) | `--out apps/c2-web/public/fixtures/demo.json`                                   |
| 50 searchers, 60 minutes                   | `--count 50 --duration-min 60 --out apps/c2-web/public/fixtures/demo.json`      |
| Custom center or radius                    | `--center 31.7,35.2 --radius-m 800 --out apps/c2-web/public/fixtures/demo.json` |
| Different deterministic walk               | `--seed other-name --out apps/c2-web/public/fixtures/demo.json`                 |

All generator options are documented in [`tools/fixture-gen/README.md`](../../tools/fixture-gen/README.md). With the default seed (`42`), the incident ID is always `abaff4db-13f0-4382-9254-b965b2f84827`, so the incident URL is:

```text
http://localhost:5173/incidents/abaff4db-13f0-4382-9254-b965b2f84827
```

With a custom `--seed`, print the incident ID with:

```bash
node -e "console.log(require('./apps/c2-web/public/fixtures/demo.json').snapshots.operations.incident.incidentId)"
```

### 2.3 Run the Sprint 1 demo script

Open the incident URL in Chrome (`1440×900` or larger) and follow the steps of [sprint-01.md](../backlog/sprint-01.md) §2:

| #   | Action                                                                                                                                           | Expected observation                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Open `http://localhost:5173/incidents/abaff4db-13f0-4382-9254-b965b2f84827`                                                                      | The orange **EXERCISE** banner ("Exercise incident: this is not a real operation") is permanently visible under the header (FR-217) and cannot be dismissed. The home page (`/`) has no banner. The stream health indicator in the header shows **Live**. ![Sprint 1 overview](img/01-overview.png)                                                                                                                                                 |
| 2   | Drag with left mouse button to pan; drag with right mouse button (or `Shift` + arrow keys) to rotate and tilt; scroll wheel (or `+`/`-`) to zoom | Dark 3D terrain with relief when tilted (FR-701). Layer checkboxes in the legend toggle the search area, reference points, and participants independently (FR-702).                                                                                                                                                                                                                                                                                 |
| 3   | Watch the searchers move for ~2 minutes                                                                                                          | 40 simulated searchers glide smoothly inside the yellow search-area circle around the primary reference point diamond, without extrapolating past their last received position (FR-703). About **1 min 43 s** after page load, **Sim-02** stops reporting and transitions from `OK` to **`No comms`** (and its map marker changes to a ring). ![Sprint 1 No comms](img/02-no-comms.png)                                                             |
| 4a  | Click a searcher marker on the map (or a row in the participant list)                                                                            | The searcher highlights in both the list and on the map, and the slide-in details panel opens with state, communication status, live-ticking "Last update", coordinates, accuracy, and battery (FR-704, FR-308). ![Selected participant](img/03-selected-on-map.png)                                                                                                                                                                                |
| 4b  | Click **Focus on participant** in the details panel, then click **Focus on the search area**                                                     | **Focus on participant** frames that searcher; **Focus on the search area** frames the entire search-area circle, north-up (FR-711). ![Search area focus](img/04-search-area-focus.png)                                                                                                                                                                                                                                                             |
| 5   | Select **עברית** in the header language selector                                                                                                 | The entire layout flips to right-to-left (`dir="rtl"`) and all strings switch to Hebrew **without reloading the page** (NFR-1001). Select **English** to return to LTR. ![Hebrew RTL](img/05-hebrew-rtl.png)                                                                                                                                                                                                                                        |
| 6   | Show the NFR-106 FPS measurement and the mobile spike report                                                                                     | Rendering performance report: [`docs/performance/c2-rendering.md`](../performance/c2-rendering.md) (all 4 scenarios exceed the 60 FPS target on the reference workstation: 115.7–142.9 avg FPS with 50 participants). Mobile feasibility spike report (S1-13 / S2-23): [`spikes/mobile-feasibility/REPORT.md`](../../spikes/mobile-feasibility/REPORT.md) and [`spikes/mobile-feasibility/RUNBOOK.md`](../../spikes/mobile-feasibility/RUNBOOK.md). |

Stop the Vite dev server with `Ctrl+C` before starting Part 2 so port `5173` is free.

---

## 3. Part 2: Sprint 2 Demo (Live Feed)

What this demo shows ([sprint-02.md](../backlog/sprint-02.md) §4): the same C2 map fed live by `HubFeed` over SignalR (`/hubs/c2`, 500 ms position batching) and the generated OpenAPI snapshot clients through `edge-gateway`, backed by `operations`, `telemetry`, `realtime-gateway`, `simulator`, PostgreSQL/PostGIS, and NATS JetStream.

### 3.1 Step 1 — Start the Compose stack and open an Exercise incident

From the repository root:

```bash
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait
npm ci
node tools/demo/src/demo.mjs open
```

The first build compiles the .NET 10 services and the production C2 bundle and takes a few minutes. `--wait` returns once `postgres`, `nats`, `db-init`, `operations`, `telemetry`, `realtime-gateway`, `simulator`, `edge-gateway`, and `c2-web` are ready.

`demo.mjs open` calls `POST /v1/incidents` on `operations` through `edge-gateway` (`http://localhost:5000`) as the development Exercise Controller principal (D5, D7), stores the incident ID in `tools/demo/.last-run.json`, and prints the C2 URL:

```text
Incident <incidentId> (exercise) opened.

Open the C2: http://localhost:5173/incidents/<incidentId>
```

### 3.2 Step 2 — Open the C2 on the empty live incident

Open the printed `http://localhost:5173/incidents/<incidentId>` link in Chrome.

- The persistent orange **EXERCISE** banner is visible (FR-217).
- The header shows the **Live** connection and stream-health indicator (`StreamHealthIndicator`, ICD-002 §1.1 rule 6).
- The search area circle and primary reference point are rendered from the `operations` snapshot, and the participant list is empty ("No participants in this incident yet").

![Step 2: Empty live Exercise incident in the C2](img/step-2-empty-incident.png)

### 3.3 Step 3 — Start a seeded simulator run (30–50 searchers)

```bash
node tools/demo/src/demo.mjs start --count 40 --seed 1
```

(Or run Steps 1 and 3 together in one command with `node tools/demo/src/demo.mjs up --count 40 --seed 1`; use `--count 50` for full MVP capacity.)

The `simulator` service creates 40 simulated participations through `operations`, transitions them to `scanning`, and uploads location batches to `telemetry` (ICD-001). Within seconds, all 40 searchers appear in the C2 participant list (badged **Simulated**) and move smoothly inside the search area as 500 ms batched `participant.positions.v1` messages arrive over `/hubs/c2`.

![Step 3: 40 simulated searchers moving live on the C2 map](img/step-3-simulated-searchers.png)

### 3.4 Step 4 — Pause and resume one searcher's uplink (`No comms`)

Pause searcher 1's uplink (it keeps sampling into its local buffer while uploads stop):

```bash
node tools/demo/src/demo.mjs pause 1
```

After `T1` (`3 × uploadIntervalSec` = 15 s with the default 5 s upload interval, NFR-402), `telemetry` detects the silence and publishes `sar.telemetry.comm-status-changed.v1`. Searcher 1's status in the C2 changes to **No comms** and its map marker changes to an orange hollow ring (after `T2` = 10 min it transitions to **Lost contact**).

![Step 4a: Searcher 1 shows No comms after pausing its uplink](img/step-4-paused-no-comms.png)

Resume searcher 1's uplink:

```bash
node tools/demo/src/demo.mjs resume 1
```

The buffered reports upload in order (`telemetry` deduplicates and persists them), and Searcher 1's status in the C2 returns to **OK**.

![Step 4b: Searcher 1 returns to OK after resuming its uplink](img/step-4-resumed-ok.png)

### 3.5 Step 5 — Restart `realtime-gateway` mid-run (NFR-801)

Restart the stateless SignalR gateway while the simulator run is active:

```bash
docker compose -f deploy/compose/compose.yaml --profile full restart realtime-gateway
```

Watch the C2 header:

1. While the WebSocket connection drops, the header indicator changes from **Live** to **Reconnecting** (and **Resyncing** while snapshots reload), so a stale picture is never shown as live (ICD-002 §1.1 rule 6).
2. Within a few seconds (well within the 30 s budget of NFR-801), `HubFeed` reconnects with exponential backoff, re-subscribes to the incident, reloads the `operations` and `telemetry` snapshots, reconciles buffered live messages by `seq`/`fromSeq`, and returns to **Live** with all 40 searchers and no duplicates or missing participants.

![Step 5: Header shows Reconnecting during realtime-gateway restart before resyncing back to Live](img/step-5-gateway-restart.png)

### 3.6 Step 6 — Stop NATS for 60 seconds (fault isolation & outbox drain, NFR-802 / NFR-803)

Stop the NATS JetStream broker while the simulator continues uploading:

```bash
docker compose -f deploy/compose/compose.yaml --profile full stop nats
```

Wait 60 seconds and check the simulator status during the outage:

```bash
node tools/demo/src/demo.mjs status
```

- **Uploads are still acknowledged (`200 OK`):** `uploaded` counts continue to climb for every searcher (`telemetry` persists each batch and its transactional outbox entry in PostgreSQL without requiring NATS to be up, NFR-802, NFR-803).
- Start NATS again after 60 seconds:

```bash
docker compose -f deploy/compose/compose.yaml --profile full start nats
```

- **Outbox drains and the map catches up:** `telemetry`'s outbox relay publishes the queued events to NATS JetStream, `realtime-gateway` reconnects its consumer and triggers a stream resync, and the C2 map catches up automatically within seconds.

![Step 6: After NATS returns from a 60-second outage, the outbox drains and the C2 map is Live](img/step-6-nats-recovered.png)

Automated verification of Steps 5 and 6 (plus restarting `telemetry` and `operations` mid-run and asserting zero lost acknowledged reports in the PostgreSQL database) lives in [`tests/e2e`](../../tests/e2e/README.md) (`npm run e2e -w @sar/e2e`, S2-22) and runs in the nightly / on-demand GitHub Actions workflow [`.github/workflows/e2e-faults.yml`](../../.github/workflows/e2e-faults.yml).

### 3.7 Step 7 — NFR-101 latency measurement result (S2-21) and spike report

- **NFR-101 Location Display Latency (S2-21):** [`docs/performance/c2-latency.md`](../performance/c2-latency.md). Measured in the real C2 browser against the live Compose stack with **50 simulated searchers** over 180 seconds (1,785 position updates across 289 batched messages), using the server-clock offset of ICD-002 §2.1:
  - **500 ms default batching window:** **p50 = 656 ms, p95 = 946 ms** (backend receive-to-gateway-message p50 = 539 ms, p95 = 774 ms; gateway-to-WebSocket p50 = 3 ms, p95 = 27 ms; WebSocket-to-`requestAnimationFrame` p50 = 116 ms, p95 = 220 ms). **Meets NFR-101 ($p95 \le 2\text{ s}$) with > 1 s of margin.**
  - **250 ms comparison (`Sar:RealtimeGateway:PositionBatchWindowMs=250`):** p50 = 563 ms, p95 = 795 ms, at the cost of +111% more hub messages (610 messages). Recommendation (`OQ-023` for `ICD2-OP-1`): keep the 500 ms window.
  - To re-run the measurement live: `node apps/c2-web/scripts/measure-latency.ts --duration-s 180 --warmup-s 25` (add `--software-gl` on headless machines without a hardware GPU).
- **Mobile feasibility spike (S1-13 / S2-23):** [`spikes/mobile-feasibility/REPORT.md`](../../spikes/mobile-feasibility/REPORT.md).

### 3.8 Stop the Sprint 2 stack

```bash
node tools/demo/src/demo.mjs stop                                    # stops the run and checks out its participations
docker compose -f deploy/compose/compose.yaml --profile full down    # add --volumes to drop stored database and NATS data
```

---

## 4. Troubleshooting

| Symptom                                                              | Cause and fix                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker compose` cannot connect to the engine on Windows             | Make sure Docker Desktop is running ("Engine running" with WSL 2) and `$env:DOCKER_HOST` (PowerShell) / `$DOCKER_HOST` (Bash) is empty.                                                                                                                                                                                                                             |
| `docker compose ... --wait` fails on an older Compose version        | Upgrade to Docker Compose v2.30+ (`docker compose version`); `--wait` with the one-shot `db-init` container requires v2.30 or later.                                                                                                                                                                                                                                |
| C2 header indicator stays on **Reconnecting** or **Failed** (Part 2) | Check container health with `docker compose -f deploy/compose/compose.yaml --profile full ps` and inspect logs with `docker compose -f deploy/compose/compose.yaml --profile full logs edge-gateway realtime-gateway`. Also open the C2 via `http://localhost:5173` (not `http://127.0.0.1:5173`) so the browser `Origin` matches `Sar:EdgeGateway:AllowedOrigins`. |
| `demo.mjs open` fails with `ECONNREFUSED`                            | The Compose stack is not up yet, or `SAR_EDGE_URL` does not point to `http://localhost:5000`.                                                                                                                                                                                                                                                                       |
| Part 1 shows "The incident cannot be shown" or a `VITE_FEED` error   | Check that `apps/c2-web/.env.local` exists (copied from `.env.example` with `VITE_FEED=mock`) and `apps/c2-web/public/fixtures/demo.json` was generated (§2.1).                                                                                                                                                                                                     |
| The map canvas is gray or has no 3D relief                           | The browser cannot reach the hosted OpenFreeMap (`https://tiles.openfreemap.org/planet`) or Mapterhorn tile sources (DD-1).                                                                                                                                                                                                                                         |
| Inspect backend traces, structured logs, and metrics (Part 2)        | Open the Aspire Dashboard at `http://localhost:18888`.                                                                                                                                                                                                                                                                                                              |

---

## 5. Verification Record (S2-24)

Both parts of this runbook were executed literally on 2026-11-26 on a clean checkout (Linux 6.18.57 x86_64, Node v22.23.5, Docker 29.10.0, Compose v5.8.0, Chromium 158.0.8127.36):

1. **Part 1 (Sprint 1 recorded feed):** Built `@sar/contracts` and `@sar/fixture-gen`, copied `.env.example` to `.env.local`, generated `apps/c2-web/public/fixtures/demo.json` (without `--start-time`, verifying S2-18 time rebasing), started Vite, and verified all 6 steps in Chromium: persistent EXERCISE banner (`01-overview.png`), `Sim-02` transitioning to `No comms` at ~103 s (`02-no-comms.png`), map/list selection and details panel with live-ticking relative times (`03-selected-on-map.png`), camera focus on search area (`04-search-area-focus.png`), and runtime switch to Hebrew/RTL without page reload (`05-hebrew-rtl.png`).
2. **Part 2 (Sprint 2 live feed):** Built and started `docker compose --profile full up -d --build --wait`, opened an Exercise incident with `node tools/demo/src/demo.mjs open`, verified the empty incident view with **Live** stream-health indicator (`step-2-empty-incident.png`), started 40 seeded searchers with `demo.mjs start --count 40 --seed 1` (`step-3-simulated-searchers.png`), paused searcher 1 with `demo.mjs pause 1` and observed **No comms** after T1 (`step-4-paused-no-comms.png`), resumed searcher 1 with `demo.mjs resume 1` and observed recovery to **OK** (`step-4-resumed-ok.png`), restarted `realtime-gateway` and observed the **Reconnecting** header indicator followed by automatic resync back to **Live** with 40 searchers (`step-5-gateway-restart.png`), stopped `nats` for 60 s while verifying `demo.mjs status` upload counts rose from 147 to 177 per searcher, restarted `nats` and observed outbox catch-up back to **Live** (`step-6-nats-recovered.png`), and stopped the run (`demo.mjs stop`, all 40 searchers checked out).
