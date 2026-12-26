# Alert Latency (S7-11, NFR-102, NFR-103)

Status: **measured on a 4 vCPU cloud container, not on the reference Compose host.** The numbers describe this host and this load only; the run on the reference host is still open.

## Method

`npm run measure:alert-latency -w @sar/demo` (`tools/demo/src/measure-alert-latency.mjs`) on a running Compose stack. The script opens its own Exercise incident and is itself the field: 50 simulated participations (simulator client credentials), each sampling every 2 s and uploading every 5 s, pulling its downlink every 5 s, and subscribed to `/hubs/field` (WebSocket). A C2 user (Incident Commander) is subscribed to `/hubs/c2` (WebSocket). Every request goes through the edge gateway. Percentiles are nearest rank. The server clock offset is estimated as ICD-002 section 2.1 describes, from `subscribeIncident`.

- **NFR-102:** 300 SOS events, one every 200 to 600 ms, round-robin over the 50 participations. Measured from `receivedAt` of `telemetry` (the event of `priority-event-received`), and also from the send of the request, to the arrival of `alert.upserted.v1` on the C2 connection. Each SOS is resolved afterwards.
- **NFR-103:** 12 critical broadcasts to all, 7 to 12 s apart (off the 5 s cycles), 600 recipient messages. Measured from `createdAt` of the downlink message (its creation by `operations`), and also from the send of the C2 request, to the first receipt per channel: hub push, batch response, pull. A message is acknowledged only after all three channels had it (or after 20 s), so no channel loses a sample.

## Run

| Item       | Value                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| Date       | 2026-12-26, 13:18:51 to 13:23:40 UTC (289 s in all; NFR-102 phase 119 s, NFR-103 phase 140 s)                |
| Commit     | Services: Compose stack (profile `full`) built from `main` at `4938527`                                      |
| Host | Shared cloud container, 4 vCPU, 15 GiB RAM, Docker 29; the load generator ran on the same host, and other build and test jobs ran on it (load average about 10 shortly after the run) |
| Load | 50 measured searchers (2 795 batch uploads, one C2 subscriber; 0 upload, pull, or acknowledgement failures), **plus** a simulator run of 50 more searchers that was already active on the stack |
| Clock      | Estimated offset 0 ms (best round trip 1 ms)                                                                 |
| Raw result | [alerts-latency.json](alerts-latency.json)                                                                   |

## Results

### NFR-102 (priority event to C2 alert; target p95 at most 5 s)

| From                     | Samples | p50    | p95    | max    |
| ------------------------ | ------- | ------ | ------ | ------ |
| `receivedAt` (telemetry) | 300     | 324 ms | 517 ms | 690 ms |
| Send of the request      | 300     | 338 ms | 550 ms | 827 ms |

No event was lost: all 300 alerts arrived on the live connection.

### NFR-103 (C2 message to the field; target p95 at most 5 s)

| Channel                          | Samples | p50, from creation | p95, from creation | max      | p95, from C2 request |
| -------------------------------- | ------- | ------------------ | ------------------ | -------- | -------------------- |
| Hub push (`/hubs/field`)         | 600     | 302 ms             | 1 205 ms           | 1 268 ms | 1 262 ms             |
| Batch response alone (every 5 s) | 600     | 2 843 ms           | **5 226 ms**       | 6 722 ms | **5 271 ms**         |
| Pull alone (every 5 s)           | 600     | 3 100 ms           | **5 268 ms**       | 6 626 ms | **5 291 ms**         |
| First of any channel             | 600     | 302 ms             | 1 205 ms           | 1 268 ms | 1 262 ms             |

- With the hub connected, the p95 is within 5 s.
- **Without the hub, neither fallback channel alone meets 5 s at a 5 s interval** (p95 about 5.2 to 5.3 s). The Compose simulator does not set `Sar:Simulator:FieldHubUrl`, so in the demo the simulated searchers receive by batch response and pull only.

## Not measured

- The reference Compose host.
- The device and screen parts of the SRS criteria (NFR-102 AC 1, NFR-103 AC 1): the start is the request of a script, the end is the arrival at a Node client. C2 rendering and a phone's network and display are not included. A field client that treats a push as a wake-up and then pulls (ICD-001 section 4.4) adds one request.
- The other critical messages of NFR-103 (disconnect, removal): only the broadcast was measured.
- One run only; no repeated runs, and no longer soak.
- A quiet host: the extra searchers and the other jobs make this a busier run than the method asks for, and their share of the latency is not known.
