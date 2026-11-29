# ADR-0014: Two Telemetry Message Classes: Routine (Batched) and Priority (Immediate)

| Field   | Value                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted** (records a decision made in ConOps §4.7 and SRS Area 5)                                          |
| Date    | 2026-11-25                                                                                                    |
| Decider | Yossi (Product Owner)                                                                                         |
| Related | conops §4.7, §10 item 2; FR-504, FR-505, FR-508, FR-509, FR-811; NFR-102, NFR-103, NFR-303, NFR-501; ADR-0005 |

## Context

Battery life is the key constraint in the field (conops §3.4): continuous transmission drains the battery. Yet critical events (SOS, subject found) and critical C2 messages ("stop search", disconnect) must arrive within seconds.

## Options

| Option                                                                   | Pros                                      | Cons                                                             |
| ------------------------------------------------------------------------ | ----------------------------------------- | ---------------------------------------------------------------- |
| A. Single channel, frequent uploads                                      | Simple                                    | High battery use; critical events still wait for the next upload |
| B. Single channel, batched uploads                                       | Saves battery                             | Critical events delayed by the upload interval                   |
| C. Two classes: routine batched + priority immediate, in both directions | Battery saving and fast critical delivery | Two code paths with different retry and storage rules            |

## Decision

**Option C**, as approved in the ConOps and SRS:

1. **Routine (field → server):** location samples with battery and accuracy, sampled at a configurable interval, buffered durably, uploaded in batches at a configurable upload interval (FR-504, FR-505).
2. **Priority (field → server):** SOS, Subject found, Critical finding, Battery critical, Check-out, false-alarm cancel. Sent immediately, bypassing the routine queue, persisted on the device, retried until confirmed (FR-508, NFR-303).
3. **Priority (server → field):** critical broadcast, disconnect, removal, purge instructions. Delivered through the durable per-recipient mechanism of ADR-0005 (FR-509).
4. Both classes use the same canonical contracts for every location source (ADR-0011).

## Consequences

- Separate endpoints and schemas for routine batches and priority events (ICD-001).
- The mobile app keeps two durable stores: the routine buffer and the priority outbox.
- Latency targets differ: NFR-101 for routine display, NFR-102/103 for priority.
