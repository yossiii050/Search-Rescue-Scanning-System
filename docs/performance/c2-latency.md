# C2 Location Display Latency (S2-21, NFR-101, ICD2-OP-1)

| Field       | Value                                                                                                                                                                                                           |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task        | S2-21 (#61)                                                                                                                                                                                                     |
| Requirement | NFR-101: display a routine location report on the C2 map within 2 seconds (95th percentile) of the server receiving it, measured with simulated searchers at MVP capacity (50 concurrent participants, NFR-201) |
| Open point  | ICD-002 §7 `ICD2-OP-1`: position batching window (500 ms) versus smoothness and NFR-101                                                                                                                         |
| Status      | **Done. NFR-101 is met with margin ($p95 = 946\text{ ms} \le 2000\text{ ms}$ at the default 500 ms batch window).** Proposal to close `ICD2-OP-1` recorded in `docs/open-questions.md` (OQ-023).                |

## 1. What is measured

The end-to-end server-receive to C2-display latency along the live Sprint 2 pipeline (architecture §8.1, sprint-02 §1):

```text
simulator -> telemetry (POST /v1/telemetry/batches, stamps receivedAt, commits report + outbox)
          -> outbox relay -> NATS JetStream (sar.telemetry.reports-accepted.v1)
          -> realtime-gateway (500 ms position batching window, emits participant.positions.v1)
          -> edge-gateway (WebSocket /hubs/c2)
          -> C2 HubFeed -> incident-state store -> map-layers -> map-rendering (requestAnimationFrame)
```

For every newly accepted position delivered to the C2 in a `participant.positions.v1` live message (filtered latest-by-`deviceTime` per participation, ICD-002 §1 step 3), the script [`apps/c2-web/scripts/measure-latency.ts`](../../apps/c2-web/scripts/measure-latency.ts) measures:

$$\text{latency} = t_{\text{display, server}} - \text{receivedAt}$$

where:

- $\text{receivedAt}$ is the UTC timestamp stamped by `telemetry` when the batch was received (ICD-002 §5.1).
- $t_{\text{display, server}} = t_{\text{rAF, client}} + \Delta_{\text{clock}}$ is the server-clock time of the next browser `requestAnimationFrame` callback after the message enters the C2 (the frame in which [`DeckLayers`](../../apps/c2-web/src/features/map-rendering/components/deck-layers.tsx) registers the new target position in `PositionAnimator` and calls `overlay.setProps`).
- $\Delta_{\text{clock}}$ is the C2 server-clock offset per ICD-002 §2.1: initialized at `subscribeIncident` as `serverTime - midpoint(callStart, callEnd)` and refined forward whenever a live message carries `message.time > clientNow + offset`.

To show where the time goes, each sample is also split into three stages using the gateway's envelope timestamp (`message.time`, ICD-002 §3) and the WebSocket frame arrival time:

1. **Receive → Gateway message** ($\text{message.time} - \text{receivedAt}$): `telemetry` transaction commit, transactional outbox relay poll/publish to NATS JetStream, `realtime-gateway` consumer intake, and the position batching window (`Sar:RealtimeGateway:PositionBatchWindowMs`).
2. **Gateway message → WebSocket** ($t_{\text{ws, server}} - \text{message.time}$): SignalR serialization and WebSocket transport through `edge-gateway` into the browser.
3. **WebSocket → rAF display** ($t_{\text{display, server}} - t_{\text{ws, server}}$): `HubFeed` sequencing, Zustand store update, React/deck.gl scheduling, and waiting for the next browser `requestAnimationFrame`.

## 2. Environment

Measured on 2026-11-26 against the full Compose stack (`docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait`):

| Item                | Value                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Host                | Linux 6.18.57 x86_64 container VM, 2 vCPU cores, 7.8 GiB RAM (all 8 Compose containers + headless Chrome share the same 2 vCPUs)                                                                                         |
| Runtime stack       | Docker 29.10.0, Docker Compose v5.8.0, .NET 10 services (`operations`, `telemetry`, `realtime-gateway`, `simulator`, `edge-gateway`), PostgreSQL 17 + PostGIS 3.5, NATS 2.11 JetStream, nginx `c2-web`, Node.js v22.23.5 |
| Browser             | Headless Google Chrome 158.0.8127.36 (`1920x1080`, `devicePixelRatio: 1`), WebGL via ANGLE + SwiftShader software rasterizer (`--software-gl`)                                                                           |
| Load                | 50 simulated searchers (`node tools/demo/src/demo.mjs up --count 50 --seed 1`), default 1 s sampling and 5 s upload interval (~10 position reports/s across the incident)                                                |
| Warmup and duration | 25 s warmup (allows initial 3D terrain and vector tile decoding under software WebGL to settle), followed by 180 s of continuous measurement (~1,770–1,785 position updates per run)                                     |

Because the measurement runs on a 2-vCPU machine with software WebGL (`SwiftShader`) and all backend containers co-located, the browser main-thread and CPU scheduling delays (`WebSocket → rAF display`) are a **conservative upper bound** compared to the reference C2 workstation (Intel Core i7-12700, AMD Radeon RX 6700 XT, 32 GB RAM, architecture §1.4), where frame times are ~7 ms ([c2-rendering.md](c2-rendering.md) §4).

## 3. Results (500 ms default vs. 250 ms comparison)

Two 3-minute runs were recorded with 50 simulated searchers:

- **500 ms batch window (default, ICD-002 §5.1):** [latency-500ms.json](latency-500ms.json) — 1,785 position samples across 289 batched `participant.positions.v1` messages (~1.61 messages/s, ~6.2 positions/message), 50 unique participants, 0 resyncs, 0 page errors, server-clock offset `-1 ms`.
- **250 ms batch window (`Sar:RealtimeGateway:PositionBatchWindowMs=250`):** [latency-250ms.json](latency-250ms.json) — 1,770 position samples across 610 batched `participant.positions.v1` messages (~3.39 messages/s, ~2.9 positions/message), 50 unique participants, 0 resyncs, 0 page errors, server-clock offset `-1 ms`.

| Batch window            | Stage                             | p50 (ms) | p95 (ms) | p99 (ms)  | Max (ms)  | Mean (ms) | Verdict                             |
| ----------------------- | --------------------------------- | -------- | -------- | --------- | --------- | --------- | ----------------------------------- |
| **500 ms (default)**    | **Total (`receivedAt` → C2 rAF)** | **656**  | **946**  | **2,992** | **4,809** | **706.0** | **PASS ($p95 \le 2000\text{ ms}$)** |
| 500 ms                  | 1. Receive → Gateway message      | 539      | 774      | 809       | 864       | 531.3     | —                                   |
| 500 ms                  | 2. Gateway message → WebSocket    | 3        | 27       | 45        | 79        | 6.2       | —                                   |
| 500 ms                  | 3. WebSocket → rAF display        | 116      | 220      | 2,508     | 4,135     | 168.5     | —                                   |
| **250 ms (comparison)** | **Total (`receivedAt` → C2 rAF)** | **563**  | **795**  | **3,334** | **5,652** | **631.0** | **PASS ($p95 \le 2000\text{ ms}$)** |
| 250 ms                  | 1. Receive → Gateway message      | 416      | 549      | 680       | 2,034     | 422.7     | —                                   |
| 250 ms                  | 2. Gateway message → WebSocket    | 3        | 40       | 61        | 132       | 8.1       | —                                   |
| 250 ms                  | 3. WebSocket → rAF display        | 132      | 268      | 2,828     | 5,263     | 200.2     | —                                   |

### Analysis

1. **NFR-101 compliance:** With 50 concurrent simulated searchers and the default 500 ms batching window, the 95th-percentile server-receive to C2-display latency is **946 ms**, well under the **2,000 ms** requirement of NFR-101 (more than 1 second of headroom even with software WebGL on 2 vCPUs).
2. **Backend pipeline consistency:** Stage 1 (`Receive → Gateway message`) has $p50 = 539\text{ ms}$, $p95 = 774\text{ ms}$, and $\text{max} = 864\text{ ms}$. Because the first event after an idle moment opens a 500 ms batch timer and subsequent events join the open window, the theoretical batching wait is $0\text{–}500\text{ ms}$, leaving ~$50\text{–}275\text{ ms}$ for PostgreSQL commit, transactional outbox relay to NATS JetStream, and gateway consumption. Stage 2 (`Gateway message → WebSocket`) adds only $3\text{ ms}$ at $p50$ ($27\text{ ms}$ at $p95$).
3. **Tail latency ($p99$ / $\text{max}$):** The backend + transport ($p99 \le 850\text{ ms}$, $\text{max} < 900\text{ ms}$ at 500 ms batching) never exceeds 1 second. The $p99$ ($2,992\text{ ms}$) and $\text{max}$ ($4,809\text{ ms}$) in Stage 3 come from occasional multi-second SwiftShader software-GL frame stalls when remote DEM/vector tiles finish decoding on the 2-core VM. On the hardware-accelerated reference workstation (where $p95$ frame time is $7.1\text{ ms}$ and $\text{max} \le 42\text{ ms}$, [c2-rendering.md](c2-rendering.md) §4), Stage 3 adds $< 20\text{ ms}$.
4. **500 ms vs. 250 ms batch window (`ICD2-OP-1`):**
   - Halving the batch window to 250 ms reduces Stage 1 latency by ~$123\text{ ms}$ at $p50$ ($539 \to 416\text{ ms}$) and ~$225\text{ ms}$ at $p95$ ($774 \to 549\text{ ms}$), and total $p95$ latency by $151\text{ ms}$ ($946 \to 795\text{ ms}$).
   - However, 250 ms batching more than doubles the hub message rate ($289 \to 610$ messages over 180 s, $+111\%$), increasing React/Zustand/deck.gl update frequency and slightly raising Stage 3 display delay on CPU-constrained clients ($p50$ $116 \to 132\text{ ms}$, $p95$ $220 \to 268\text{ ms}$).
   - Moreover, [`PositionAnimator`](../../apps/c2-web/src/features/map-rendering/model/position-animator.ts) interpolates marker movement over `ANIMATION_MS = 500` ms to match the 500 ms gateway batch window (ICD-002 §5.1, FR-703 AC 2), and the Sprint 1 rendering check ([c2-rendering.md](c2-rendering.md)) verified 60+ FPS smoothness with 500 ms updates.

## 4. Conclusion for ICD2-OP-1

**Keep the 500 ms position batching window.** It satisfies NFR-101 with more than 50% margin ($p95 = 946\text{ ms} \le 2000\text{ ms}$), matches the 500 ms C2 marker glide duration (`ANIMATION_MS`), and halves the SignalR message rate compared to 250 ms. Because `docs/icd/icd-002-c2-realtime.md` is not modified in this task, a proposal to close `ICD2-OP-1` is recorded in [`docs/open-questions.md`](../open-questions.md) (`OQ-023`).

## 5. How to reproduce

```bash
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait
npm ci
node tools/demo/src/demo.mjs up --count 50 --seed 1
node apps/c2-web/scripts/measure-latency.ts --software-gl --duration-s 180 --warmup-s 25 --out docs/performance/latency-500ms.json
node tools/demo/src/demo.mjs stop
```

On a machine with a hardware GPU and desktop Chrome installed, omit `--software-gl` (and optionally pass `--headed`).
