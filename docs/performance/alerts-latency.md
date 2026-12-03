# Alert Latency (S7-11, NFR-102, NFR-103)

Status: **not measured.** The session that wrote this file had no Docker, so there is no Compose stack to measure on. No number is given.

## Method (to run on the reference Compose host)

- NFR-102: from the receipt of a priority event by `telemetry` (`receivedAt` of `priority-event-received`) to the `alert.upserted.v1` message on a subscribed C2 connection (server clock, ICD-002 section 2.1 offset), p95 over at least 200 events, with 50 simulated searchers uploading at the demo rate.
- NFR-103: from the creation of a downlink message by `operations` (`downlink-enqueued`) to its receipt by a simulated participation, over `/hubs/field` (set `Sar:Simulator:FieldHubUrl`) and, separately, by the batch response and by pull, p95 over the same load.
- Record: host (CPU, memory), the commit, the run length, the p50/p95/max per stage, and the load. Fewer than 200 samples is stated as such.

## Results

None yet.
