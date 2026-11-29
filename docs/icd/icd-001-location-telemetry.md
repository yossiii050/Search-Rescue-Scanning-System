# ICD-001: Location Telemetry

| Field     | Value                                                                                                            |
| --------- | ---------------------------------------------------------------------------------------------------------------- |
| Version   | Draft v0.2                                                                                                       |
| Date      | 2026-11-26                                                                                                       |
| Provider  | `telemetry` service (field ingress), through the edge gateway                                                    |
| Consumers | Every location source: mobile app, simulator, future hardware via `source-gateway` (ADR-0011)                    |
| Spec      | `contracts/openapi/telemetry.v1.yaml`                                                                            |
| Related   | ADR-0004, ADR-0005, ADR-0011, ADR-0014; FR-501–516, FR-1008, FR-1012; NFR-301–305, NFR-401–403, NFR-701, NFR-802 |

### Change Log

| Version | Date       | Change                                                                                                                                               |
| ------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1     | 2026-11-25 | First draft.                                                                                                                                         |
| 0.2     | 2026-11-26 | Sprint 3 planning (additive, resolves OQ-019): `404 participation.not-found` (retryable for a short time) and `409 batch.id-conflict` added to §2.6. |

This contract **is** the scanner interface (ADR-0011). Every location source uses it unchanged, and `telemetry` processes reports identically regardless of source type (FR-501).

---

## 1. Endpoints

| Method | Path                                                         | Purpose                                                             | Channel                   |
| ------ | ------------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------- |
| `POST` | `/v1/telemetry/batches`                                      | Upload a batch of routine location reports                          | Routine                   |
| `POST` | `/v1/telemetry/priority-events`                              | Send one priority event                                             | Priority                  |
| `GET`  | `/v1/telemetry/downlink?participationId={id}[&afterSeq={n}]` | Pull pending C2-to-field messages (`afterSeq` is optional, see 4.3) | Priority (server → field) |
| `POST` | `/v1/telemetry/downlink/ack`                                 | Acknowledge processed downlink messages                             | Priority (server → field) |

The source of truth for downlink queues is `operations` (ADR-0005). `telemetry` serves a replicated copy so that all field location and delivery traffic goes through one ingress.

---

## 2. Routine Batch Upload

### 2.1 Request: `LocationBatch`

Batch header fields apply to every report in the batch. **Rule:** a batch contains reports of exactly one participation and one source. A device buffer holding reports of two participations (for example, before and after a rejoin) uploads them in separate batches. This satisfies FR-502 ("each report carries the participation identifier") at the logical level: every stored report records its participation.

| Field             | Type                      | Req. | Class | Description                                                                   |
| ----------------- | ------------------------- | ---- | ----- | ----------------------------------------------------------------------------- |
| `batchId`         | uuid                      | Yes  | Int   | Client-generated; idempotency key for the whole batch.                        |
| `participationId` | uuid                      | Yes  | Int   | Participation the reports belong to.                                          |
| `sourceId`        | string (1–64)             | Yes  | Int   | Stable source identifier.                                                     |
| `sourceType`      | string (catalog)          | Yes  | Int   | `phone`, `simulator`, future types (FR-501 AC 3).                             |
| `precisionClass`  | string (catalog)          | Yes  | Int   | `consumer-gnss`, `simulated`; future: `external-gnss`, `rtk`, ... (NFR-403).  |
| `clientInfo`      | object                    | No   | Int   | `appVersion`, `platform` (`android`, `ios`, `simulator`, `web`), `osVersion`. |
| `sentAt`          | time                      | Yes  | Int   | Device time when the batch was sent (supports clock-skew detection, FR-507).  |
| `reports`         | array of `LocationReport` | Yes  | —     | 1–500 reports, ascending `seq`.                                               |

### 2.2 `LocationReport`

| Field                 | Type               | Req. | Class | Description                                                                                                                          |
| --------------------- | ------------------ | ---- | ----- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `seq`                 | int64 ≥ 0          | Yes  | Int   | Per-source sequence number (see README).                                                                                             |
| `deviceTime`          | time               | Yes  | Int   | Time the position was sampled, device clock. Time fields are Internal everywhere; the record is Personal because of its coordinates. |
| `lat`                 | number (−90..90)   | Yes  | Pers  | Latitude, WGS 84.                                                                                                                    |
| `lon`                 | number (−180..180) | Yes  | Pers  | Longitude, WGS 84.                                                                                                                   |
| `horizontalAccuracyM` | number > 0         | Yes  | Int   | Reported horizontal accuracy (radius, meters). Stored as reported (NFR-401).                                                         |
| `altitudeM`           | number             | No   | Pers  | Altitude as reported by the source.                                                                                                  |
| `altitudeReference`   | string (catalog)   | No   | Int   | `ellipsoid`, `msl`, `unknown`. Required if `altitudeM` is present.                                                                   |
| `verticalAccuracyM`   | number > 0         | No   | Int   |                                                                                                                                      |
| `speedMps`            | number ≥ 0         | No   | Int   | Speed reported by the source.                                                                                                        |
| `headingDeg`          | number 0..360      | No   | Int   | Course over ground.                                                                                                                  |
| `batteryPct`          | number 0..100      | No   | Int   | Battery level at sample time (FR-510).                                                                                               |
| `isCharging`          | boolean            | No   | Int   |                                                                                                                                      |
| `positionSource`      | string (catalog)   | No   | Int   | `gnss`, `fused`, `network`, `simulated`.                                                                                             |
| `isMockLocation`      | boolean            | No   | Int   | True if the OS reports a mock/fake location. Stored and flagged; never silently trusted.                                             |

All optional fields may be omitted; a report without them is accepted (FR-502 AC 2). Sub-meter accuracy and altitude pass through unchanged (NFR-403 AC 1).

### 2.3 Processing Rules (server)

1. **Authorization:** the caller must own the participation (participant token) or be the simulator client acting for a simulated participation of an Exercise incident (FR-513).
2. **Validation:** a malformed batch (schema violation) is rejected as a whole with `400`. A schema-valid report that violates a semantic rule is rejected individually (see 2.5) and the rest of the batch is accepted.
3. **Collection window (FR-515, FR-516, FR-214):** a report is accepted only if its `deviceTime` falls inside a period in which collection was allowed for the participation (Scanning, or safety tracking), and not after the participation ended or the incident closed.
4. **Deduplication (FR-506):** `(sourceId, seq)` is unique. A repeated report counts as a duplicate and is not stored again. A repeated `batchId` returns the original result.
5. **Ordering:** reports are stored with both `deviceTime` and server `receivedAt` (FR-502 AC 3). Downstream processing orders by `deviceTime` (FR-506 AC 2).
6. **Clock skew (FR-507):** `receivedAt − sentAt` beyond the configured threshold flags the source. Reports are still accepted.
7. **Acknowledge after persist (NFR-802):** the `200` response is sent only after accepted reports and their outbox event are committed.
8. **Time input and normalization (NFR-1003):** time fields of requests (`sentAt`, `deviceTime`) accept any RFC 3339 date-time, with any fractional precision and any offset (for example `2026-11-25T10:15:30.1234567+02:00`). The server normalizes them to UTC and truncates to milliseconds before storing, so stored values, responses, events, and live messages always use the strict form `2026-11-25T08:15:30.123Z`. Rules 3 to 6 apply to the normalized values. The reference rule is `normalizeTime` in `tools/contract-checks`.

### 2.4 Response `200`: `BatchResult`

| Field            | Type                           | Description                                               |
| ---------------- | ------------------------------ | --------------------------------------------------------- |
| `batchId`        | uuid                           | Echo.                                                     |
| `acceptedCount`  | int                            | Reports stored by this request.                           |
| `duplicateCount` | int                            | Reports already stored earlier.                           |
| `rejected`       | array of `{ seq, reasonCode }` | Individually rejected reports. Not retried by the client. |
| `serverTime`     | time                           | Server time, for display of skew diagnostics.             |
| `downlink`       | `Downlink`                     | See section 4.                                            |

**Client rule:** on `200`, the client deletes every report of the batch from its buffer (accepted, duplicate, and rejected) and processes the `downlink` before anything else (FR-1012).

### 2.5 Report Rejection Reason Codes

| `reasonCode`                       | Meaning                                                       |
| ---------------------------------- | ------------------------------------------------------------- |
| `report.outside-collection-window` | `deviceTime` outside an allowed collection period (FR-515).   |
| `report.after-participation-end`   | `deviceTime` after check-out, removal, or block (FR-516).     |
| `report.after-incident-close`      | `deviceTime` after incident closure (FR-214 AC 4).            |
| `report.invalid-coordinates`       | Out-of-range or non-finite values.                            |
| `report.future-time`               | `deviceTime` later than `receivedAt` plus the skew threshold. |

### 2.6 Error Responses (whole request)

| Status                | `reasonCode` examples                                                                       | Client behavior                                                                                                                                                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`                 | `batch.schema-invalid`, `batch.mixed-participation`, `batch.too-large`                      | Do not retry unchanged; log. Split or fix if possible.                                                                                                                                                                                                                                                                                      |
| `401`                 | `auth.token-invalid`                                                                        | Refresh token, retry.                                                                                                                                                                                                                                                                                                                       |
| `403`                 | `participation.not-owned`, `participation.ended`, `user.blocked`, `incident.access-revoked` | Stop collection for that participation; process downlink pull (may contain purge).                                                                                                                                                                                                                                                          |
| `404`                 | `participation.not-found`                                                                   | The participation is not (yet) known to `telemetry`. Its read model is eventually consistent with `operations` (ICD-004), so a participation created moments ago may not be visible yet. Keep the batch buffered and retry with backoff for a short time (initially up to 60 s); after that, treat as `participation.ended`. Added in v0.2. |
| `409`                 | `batch.id-conflict`                                                                         | The `batchId` was already used for another participation. Do not retry unchanged; generate a new `batchId` for the batch. The original result of the other participation is never returned. Added in v0.2.                                                                                                                                  |
| `413`                 | `batch.too-large`                                                                           | Split the batch.                                                                                                                                                                                                                                                                                                                            |
| `429`                 | `rate.limited`                                                                              | Retry after `Retry-After`.                                                                                                                                                                                                                                                                                                                  |
| `5xx` / network error | —                                                                                           | Keep the batch buffered; retry with exponential backoff and jitter (NFR-304).                                                                                                                                                                                                                                                               |

---

## 3. Priority Events

### 3.1 Request: `PriorityEvent`

| Field             | Type             | Req. | Class   | Description                                                                                                          |
| ----------------- | ---------------- | ---- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| `eventId`         | uuid             | Yes  | Int     | Client-generated; idempotency key.                                                                                   |
| `participationId` | uuid             | Yes  | Int     |                                                                                                                      |
| `sourceId`        | string           | Yes  | Int     |                                                                                                                      |
| `sourceType`      | string (catalog) | Yes  | Int     |                                                                                                                      |
| `type`            | string (catalog) | Yes  | Int     | `sos`, `subject-found`, `critical-finding`, `battery-critical`, `check-out`, `false-alarm-cancel`.                   |
| `deviceTime`      | time             | Yes  | Int     | Time of the user action or trigger.                                                                                  |
| `position`        | object           | No   | Pers    | `lat`, `lon`, `horizontalAccuracyM`, optional `altitudeM`, `altitudeReference`. Omitted only if no fix is available. |
| `batteryPct`      | number           | No   | Int     |                                                                                                                      |
| `payload`         | object           | No   | by type | Type-specific, see 3.2.                                                                                              |

### 3.2 Type-Specific Payload

| `type`               | Payload fields                                                                                    | Notes                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `sos`                | `text?` (Pers)                                                                                    | Text can be added later through a follow-up event (planned).          |
| `subject-found`      | `text?` (Sens)                                                                                    | Distributed only per FR-809.                                          |
| `critical-finding`   | `text?` (Pers)                                                                                    |                                                                       |
| `battery-critical`   | —                                                                                                 | Sent once per crossing (FR-510 AC 2).                                 |
| `check-out`          | `taskOutcome?` (`completed`, `partially-completed`, `not-completed`, or absent), `reason?` (Pers) | Client uploads buffered routine reports before sending (FR-317 AC 3). |
| `false-alarm-cancel` | `cancelsEventId` (uuid)                                                                           | FR-807.                                                               |

In `contracts/schemas/location.schema.json` each type has its own payload schema and `PriorityEvent` is a `oneOf` discriminated by `type`; the wire format is unchanged. The class of `payload` follows the type: `sos` and `critical-finding` Pers, `subject-found` Sens, `check-out` Pers, `false-alarm-cancel` Int. `false-alarm-cancel` requires `payload.cancelsEventId`. A new event type is an additive new variant.

### 3.3 Response `202 Accepted`

| Field        | Type   | Description                                                                               |
| ------------ | ------ | ----------------------------------------------------------------------------------------- |
| `eventId`    | uuid   | Echo.                                                                                     |
| `receivedAt` | time   | Server receive time.                                                                      |
| `status`     | string | `received` (stored durably; NFR-802). A repeated `eventId` returns the original response. |

`202` means **delivered** (FR-508 AC 3). Domain results (for example, "check-out confirmed") arrive later through the downlink. Until then, the client shows the action as pending (FR-317 AC 4).

Errors follow section 2.6. A priority event is retried until it receives `202` or a non-retryable `4xx` (NFR-303).

---

## 4. Downlink (server → field)

### 4.1 `Downlink` Object (in batch responses and pull responses)

| Field           | Type                       | Description                                                                                                                                                                                         |
| --------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `messages`      | array of `DownlinkMessage` | Pending messages with `recipientSeq` greater than the client's last acknowledged sequence, ascending.                                                                                               |
| `collection`    | object                     | `mode`: `scanning`, `safety`, or `stop`. Tells the device whether it may collect location (FR-515).                                                                                                 |
| `configVersion` | int                        | Version of the participation's field settings.                                                                                                                                                      |
| `config`        | object                     | Present only if `configVersion` changed since the last response: `samplingIntervalSec`, `uploadIntervalSec`, `lowAccuracyThresholdM`, `lowBatteryPct`, `criticalBatteryPct` (FR-504 AC 1, NFR-402). |

### 4.2 `DownlinkMessage`

| Field          | Type             | Description                                                                                                                                                                                    |
| -------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recipientSeq` | int64            | Per-participation sequence, contiguous.                                                                                                                                                        |
| `messageId`    | uuid             |                                                                                                                                                                                                |
| `type`         | string (catalog) | `critical-broadcast`, `incident-disconnect`, `participation-removed`, `user-blocked`, `purge-incident-data`, `check-out-confirmed`, `priority-event-resolved`.                                 |
| `createdAt`    | time             |                                                                                                                                                                                                |
| `requiresAck`  | boolean          | True for user-visible critical messages (FR-811 AC 2).                                                                                                                                         |
| `payload`      | object           | Type-specific, discriminated by `type` (`oneOf` in the schema); codes and data only (NFR-1002). Default class Int; the free text of a `critical-broadcast` (`payload.text`, required) is Pers. |

**Client rules:**

1. Process messages in `recipientSeq` order. A gap triggers a pull with the last contiguous sequence.
2. `incident-disconnect`, `participation-removed`, `user-blocked`, and `purge-incident-data` are processed **before** any other incident data, and purge cached incident data immediately (FR-1008, FR-1009, FR-1012).
3. On (re)connection and on app start, the client pulls the downlink before loading other incident data (FR-509 AC 2).

### 4.3 Pull and Acknowledge

- `GET /v1/telemetry/downlink?participationId=[&afterSeq=]` → `200` with a `Downlink` object. `afterSeq` is optional: when absent, the server uses the last `throughSeq` acknowledged for that participation (covers reinstalls and devices that lost local state).
- `POST /v1/telemetry/downlink/ack` with `{ participationId, throughSeq, userAcknowledgedMessageIds?[] }` → `204`.
  - `throughSeq`: delivery acknowledgement (all messages up to this sequence were processed).
  - `userAcknowledgedMessageIds`: messages the user explicitly acknowledged (FR-811 AC 2). C2 sees pending / delivered / acknowledged per recipient (FR-509 AC 3).

---

## 5. Non-Functional Notes

- Typical routine report size ≈ 200 bytes JSON; a 10-report batch ≈ 1 KB gzip, well within NFR-305.
- Upload interval and sampling interval come from the downlink `config` and are never hard-coded in the client.
- The contract carries no display text.

## 6. Open Points

| #         | Point                                                                                                  | Resolution plan                                              |
| --------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| ICD1-OP-1 | Exact batch size limit (500 reports) and request size limit                                            | Confirm in the telemetry sprint load test.                   |
| ICD1-OP-2 | Whether the browser demo client (interim iPhone demos) uses `sourceType = phone` with `platform = web` | Proposed: yes. Confirm when the browser client is scheduled. |
