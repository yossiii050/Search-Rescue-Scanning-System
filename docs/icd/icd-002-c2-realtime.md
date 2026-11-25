# ICD-002: C2 Real-Time Feed
 
| Field | Value |
|---|---|
| Version | Draft v0.1 |
| Date | 2026-11-25 |
| Provider | `realtime-gateway` (live messages); `telemetry`, `coverage`, `operations` (snapshots), through the edge gateway |
| Consumer | C2 web app |
| Spec | `contracts/asyncapi/c2-realtime.v1.yaml` (live messages); snapshot endpoints in the provider specs `contracts/openapi/telemetry.v1.yaml`, `contracts/openapi/coverage.v1.yaml`, `contracts/openapi/operations.v1.yaml`; shared schemas in `contracts/schemas/c2.schema.json` |
| Related | ADR-0005, ADR-0008, ADR-0009; FR-308, FR-511, FR-512, FR-601–611, FR-702, FR-703, FR-704, FR-708; NFR-101, NFR-104, NFR-105, NFR-702 |
 
The C2 keeps a live picture by loading a **snapshot** per stream and applying **live messages** in sequence. Live delivery is a speed channel; the snapshot is the recovery path (ADR-0005).
 
---
 
## 1. Streams and Sequencing
 
Live data for an incident is divided into **streams**. Each stream has a contiguous sequence number per incident, assigned by the producing service.
 
| Stream | Producer | Content | Introduced |
|---|---|---|---|
| `telemetry` | `telemetry` | Participant positions and communication status | Sprint 2 (mocked in Sprint 1) |
| `coverage` | `coverage` | Coverage changes and coverage statistics | Coverage sprint |
| `operations` | `operations` | Participants, incident state, alerts (minimal subset in v0.1) | Sprint 2 (minimal; mocked in Sprint 1) |
 
**Client algorithm (per stream):**
1. Subscribe to the incident on the hub (section 2) and start buffering live messages.
2. Load the stream snapshot (section 4); it returns `asOfSeq`.
3. Apply buffered and subsequent messages with `seq > asOfSeq`, in order.
4. If a message arrives with `seq > lastSeq + 1` (gap), or a `stream.resync-required` message arrives, repeat from step 2 for that stream.
## 2. Hub
 
| Item | Value |
|---|---|
| Endpoint | `/hubs/c2` (SignalR, WebSocket transport) |
| Authentication | Bearer access token (ADR-0007) |
| Authorization | `c2.view` (FR-701); incident visibility per FR-119 |
 
**Client → server methods**
 
| Method | Arguments | Returns | Notes |
|---|---|---|---|
| `subscribeIncident` | `incidentId` | `{ streams: { telemetry: seq, coverage: seq, operations: seq } }` (current sequence per stream) | Adds the connection to the incident's C2 group. Rejected without `c2.view`. |
| `unsubscribeIncident` | `incidentId` | — | |
 
**Server → client method**
 
| Method | Argument |
|---|---|
| `onMessage` | `LiveMessage` envelope (section 3) |
 
## 3. `LiveMessage` Envelope

Req. column rule (all tables of this ICD): a field that is not marked optional is required.

| Field | Type | Req. | Description |
|---|---|---|---|
| `type` | string | Yes | Message type with version, for example `participant.positions.v1`. |
| `incidentId` | uuid | Yes | |
| `stream` | string | Yes | `telemetry`, `coverage`, `operations`, or `control`. |
| `seq` | int64 | Optional | Contiguous per (incident, stream). Absent for `control`, required for the other streams. |
| `time` | time | Yes | Server time the message was produced (strict form, README "Time"). |
| `data` | object | Yes | Type-specific payload. |

## 4. Snapshot Endpoints

Each provider owns the OpenAPI spec of its snapshot endpoint (contract-first); the response schemas are shared in `contracts/schemas/c2.schema.json`.

| Stream | Endpoint (via edge gateway) | Response | Spec |
|---|---|---|---|
| `telemetry` | `GET /v1/c2/incidents/{incidentId}/telemetry-snapshot` | `{ asOfSeq, participants: [TelemetrySnapshotItem] }` | `telemetry.v1.yaml` |
| `coverage` | `GET /v1/c2/incidents/{incidentId}/coverage-snapshot` | `{ asOfSeq, items: [CoverageItem], stats: CoverageStats }` | `coverage.v1.yaml` |
| `operations` | `GET /v1/c2/incidents/{incidentId}/operations-snapshot` | `{ asOfSeq, incident: IncidentSummary, participants: [ParticipantSummary] }` | `operations.v1.yaml` |

All snapshot response fields (`asOfSeq`, `participants`, `items`, `stats`, `incident`) are required.

### 4.1 `TelemetrySnapshotItem`

The item mirrors the live split between `participant.positions.v1` (section 5.1) and `participant.comm-status.v1` (section 5.2): it nests the position instead of flattening it.

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participationId` | uuid | Yes | Int | |
| `commStatus` | string | Yes | Int | As in section 5.2. |
| `lastDataReceivedAt` | time | Optional | Int | Absent until the first data was received. |
| `sourceFlags` | string[] | Optional | Int | As in section 5.2. |
| `position` | `ParticipantPosition` | Optional | Pers | Omitted until a first position has been accepted. |

Raw tracks (FR-611) are loaded on demand through a separate endpoint (planned, ICD revision), not through the live feed.

## 5. Message Types

### 5.1 `participant.positions.v1` (stream `telemetry`)
Batched: the gateway sends at most one message per incident every 500 ms, containing the latest positions received in that window (supports NFR-101 and NFR-106). `data`: `{ items: ParticipantPosition[] }` (required, at least one item).

`ParticipantPosition`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participationId` | uuid | Yes | Int | |
| `lat`, `lon` | number | Yes | Pers | Latest accepted position, by `deviceTime`. |
| `altitudeM`, `altitudeReference` | number, string | Optional | Pers / Int | `altitudeReference` is required if `altitudeM` is present. |
| `horizontalAccuracyM` | number | Yes | Int | FR-704, NFR-401. |
| `deviceTime` | time | Yes | Int | Sample time. |
| `receivedAt` | time | Yes | Int | Server receive time; basis for "last updated" (FR-511 AC 5). |
| `speedMps`, `headingDeg` | number | Optional | Int | Used for orientation of symbols. |
| `batteryPct` | number | Optional | Int | FR-308. |
| `lowAccuracy` | boolean | Yes | Int | Accuracy worse than the low-accuracy threshold (FR-512). |
| `sourceType` | string | Yes | Int | |

Display rule: the C2 animates between received positions and never extrapolates beyond the last received position (FR-703 AC 2).

### 5.2 `participant.comm-status.v1` (stream `telemetry`)

| Field | Type | Req. | Description |
|---|---|---|---|
| `participationId` | uuid | Yes | |
| `commStatus` | string | Yes | `ok`, `no-comms`, `lost-contact`, `probably-battery-depleted` (FR-511). |
| `lastDataReceivedAt` | time | Yes | |
| `sourceFlags` | string[] | Optional | `clock-skew` (FR-507), `mock-location`. |

### 5.3 `coverage.updated.v1` (stream `coverage`)

| Field | Type | Req. | Description |
|---|---|---|---|
| `upserted` | `CoverageItem[]` | Yes | New or recomputed items (recomputation happens on back-fill, FR-607). |
| `removedItemIds` | uuid[] | Yes | Items replaced by recomputation. |
| `stats` | `CoverageStats` | Yes | Current statistics after this change. |

`CoverageItem`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `itemId` | uuid | Yes | Int | |
| `participationId` | uuid | Yes | Int | |
| `teamId`, `taskId` | uuid | Optional | Int | |
| `sourceType` | string | Yes | Int | |
| `type` | string | Yes | Int | `area`; future `line`. |
| `depth` | string | Yes | Int | `thorough`; future `shallow`. |
| `quality` | string | Yes | Int | `normal` or `low-accuracy`. |
| `geometry` | GeoJSON Polygon or MultiPolygon | Yes | Pers | |
| `fromTime`, `toTime` | time | Yes | Int | |
| `elevation` | object | Optional | Pers | Reserved (FR-615). |

`CoverageStats` (always an estimate, FR-605, FR-608, FR-610):

| Field | Type | Req. | Description |
|---|---|---|---|
| `searchArea` | `{ coveredPct, lowAccuracySharePct }` | Yes | Both fields required. |
| `tasks` | `[{ taskId, coveredPct, lowAccuracySharePct }]` | Yes | All fields of an entry required. |
| `isEstimate` | boolean | Yes | Always `true`. |

### 5.4 `participant.upserted.v1` (stream `operations`, minimal in v0.1)

`data`: `ParticipantSummary`. Phone numbers, qualifications, and other participant details are loaded on selection through a details endpoint (planned), not broadcast (NFR-702).

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participationId` | uuid | Yes | Int | |
| `displayName` | string | Yes | Pers | |
| `state` | string | Yes | Int | FR-307 codes. |
| `trustLevel` | string | Yes | Int | `casual`, `trained`, `tl-qualified`. |
| `teamId` | uuid | Optional | Int | |
| `isSimulated` | boolean | Yes | Int | FR-308 AC 3. |
| `taskId` | uuid | Optional | Int | |
| `version` | int | Yes | Int | ADR-0015. |

### 5.5 `incident.updated.v1` (stream `operations`, minimal in v0.1)

`data`: `IncidentSummary`.

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `incidentId` | uuid | Yes | Int | |
| `name` | string | Yes | Pers | Incident names commonly contain the subject's name. |
| `mode` | string | Yes | Int | `exercise`, `real`. |
| `state` | string | Yes | Int | |
| `subStatus` | string | Optional | Int | |
| `primaryReferencePoint` | `{ lat, lon }` | Yes | Pers | Location linked to the subject. |
| `searchArea` | GeoJSON geometry | Yes | Pers | For rendering. For a circle the server emits a Polygon approximation with 64 vertices; coverage percentages are computed against the exact shape. |
| `searchAreaShape` | `{ type, radiusM? }` | Yes | Int | Exact shape (FR-207). `type` is an open catalog; MVP value `circle`, centered on `primaryReferencePoint`; future `polygon`, `sector` (FR-207 AC 4). `radiusM` (meters, > 0) is required when `type` is `circle` (validated by the schema and at runtime). |
| `version` | int | Yes | Int | ADR-0015. |

### 5.6 `stream.resync-required.v1` (stream `control`)
No `seq`. The client reloads that stream's snapshot.

| Field | Type | Req. | Description |
|---|---|---|---|
| `stream` | string | Yes | |
| `reasonCode` | string | Yes | |

### 5.7 Planned (later ICD revisions)
`alert.raised`, `alert.updated`, `task.upserted`, `team.upserted`, `reference-point.upserted`, `log.entry-added`, `subject.updated` (non-sensitive fields only; sensitive fields are fetched from `subject-vault` on demand, FR-1006).

---

## 6. Sprint 1 Mock Feed
In Sprint 1 there is no backend. The C2 reads a recorded feed:
- A fixture file (`MockFixture`, table below) containing a `snapshots` section (same shapes as section 4) and an ordered list of `LiveMessage` envelopes with relative time offsets.
- A `LiveIncidentFeed` interface in the C2 has two implementations: `MockFeed` (plays the fixture on a timer, deterministic) and `HubFeed` (SignalR + snapshots, Sprint 2).
- Fixtures are validated in CI against the schemas of this ICD, so swapping `MockFeed` for `HubFeed` requires no change in the rest of the C2.

`MockFixture`:

| Field | Type | Req. | Description |
|---|---|---|---|
| `fixtureVersion` | string | Yes | `"1"`. |
| `incidentId` | uuid | Yes | |
| `snapshots` | object | Yes | `telemetry` (Yes), `operations` (Yes), `coverage` (Optional; see OQ-008): snapshot bodies of section 4. |
| `messages` | array | Yes | Items in play order. |
| `messages[].offsetMs` | int ≥ 0 | Yes | Milliseconds from playback start. |
| `messages[].message` | `LiveMessage` | Yes | One of the known Sprint 1 types (section 5); real clients ignore unknown types. |

## 7. Open Points
| # | Point | Resolution plan |
|---|---|---|
| ICD2-OP-1 | Position batching window (500 ms) versus smoothness and NFR-101 | Validate in Sprint 1 performance check and Sprint 2 latency test. |
| ICD2-OP-2 | Coverage geometry size per message at growth capacity (NFR-202) | Decide simplification and tiling strategy in the coverage sprint ADR. |
