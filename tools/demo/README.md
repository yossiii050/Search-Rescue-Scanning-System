# @sar/demo

Demo script and end-to-end smoke test of the Sprint 2 stack (S2-20). Plain Node 22 (`fetch`), one dependency (`@microsoft/signalr`, for the hub in the smoke test). Everything goes through the edge gateway, with the development principal (`X-Dev-Principal`, D5).

Start the stack first: `docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait`.

```bash
node tools/demo/src/demo.mjs up --count 40 --seed 1     # open an Exercise incident (D7) and start a seeded run
node tools/demo/src/demo.mjs pause 1                    # pause searcher 1's uplink (demo step 4)
node tools/demo/src/demo.mjs resume 1
node tools/demo/src/demo.mjs status
node tools/demo/src/demo.mjs stop                       # stops the run and checks out its participations
```

`open` and `start` do the two steps of `up` separately. The last incident and run are remembered in `tools/demo/.last-run.json` (git-ignored).

| Variable            | Default                 | Meaning                                     |
| ------------------- | ----------------------- | ------------------------------------------- |
| `SAR_EDGE_URL`      | `http://localhost:5000` | Edge gateway                                |
| `SAR_C2_URL`        | `http://localhost:5173` | Only used to print the link to the C2       |
| `SAR_DEV_PRINCIPAL` | `controller`            | Development principal (Exercise Controller) |

## Smoke test (S2-20 AC 2)

```bash
npm ci
node tools/demo/src/smoke.mjs        # SMOKE_COUNT=5, SMOKE_TIMEOUT_MS=10000 by default
```

It opens an incident, subscribes to the hub, starts a run of N searchers, and asserts within the timeout that all N appear **with a position in the telemetry snapshot** and that **position messages for all N arrive on the hub**; then that the operations snapshot lists N simulated participants scanning, that stopping the run checks every participation out, and that no `stream.resync-required.v1` was needed. CI runs it against the compose stack (`.github/workflows/e2e-smoke.yml`).
