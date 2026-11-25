# ICD-002: C2 Real-Time Feed
 
| Field | Value |
|---|---|
| Version | Draft v0.1 |
| Date | 2026-11-25 |
| Provider | `realtime-gateway` (live messages); `telemetry`, `coverage`, `operations` (snapshots), through the edge gateway |
| Consumer | C2 web app |
| Spec | `contracts/asyncapi/c2-realtime.v1.yaml`, snapshot endpoints in each provider's OpenAPI spec |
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
 
| Field | Type | Description |
|---|---|---|
| `type` | string | Message type with version, for example `participant.positions.v1`. |
| `incidentId` | uuid | |
| `stream` | string | `telemetry`, `coverage`, `operations`, or `control`. |
| `seq` | int64 | Contiguous per (incident, stream). Absent for `control`. |
| `time` | time | Server time the message was produced. |
| `data` | object | Type-specific payload. |
 
## 4. Snapshot Endpoints
 
| Stream | Endpoint (via edge gateway) | Response |
|---|---|---|
| `telemetry` | `GET /v1/c2/incidents/{incidentId}/telemetry-snapshot` | `{ asOfSeq, participants: [ParticipantPosition + commStatus] }` |
| `coverage` | `GET /v1/c2/incidents/{incidentId}/coverage-snapshot` | `{ asOfSeq, items: [CoverageItem], stats: CoverageStats }` |
| `operations` | `GET /v1/c2/incidents/{incidentId}/operations-snapshot` | `{ asOfSeq, incident: IncidentSummary, participants: [ParticipantSummary] }` |
 
Raw tracks (FR-611) are loaded on demand through a separate endpoint (planned, ICD revision), not through the live feed.
 
## 5. Message Types
 
### 5.1 `participant.positions.v1` (stream `telemetry`)
Batched: the gateway sends at most one message per incident every 500 ms, containing the latest positions received in that window (supports NFR-101 and NFR-106).
 
`data.items[]`: `ParticipantPosition`
 
| Field | Type | Class | Description |
|---|---|---|---|
| `participationId` | uuid | Int | |
| `lat`, `lon` | number | Pers | Latest accepted position, by `deviceTime`. |
| `altitudeM`, `altitudeReference` | number, string | Pers / Int | Optional. |
| `horizontalAccuracyM` | number | Int | FR-704, NFR-401. |
| `deviceTime` | time | Int | Sample time. |
| `receivedAt` | time | Int | Server receive time; basis for "last updated" (FR-511 AC 5). |
| `speedMps`, `headingDeg` | number | Int | Optional; used for orientation of symbols. |
| `batteryPct` | number | Int | Optional (FR-308). |
| `lowAccuracy` | boolean | Int | Accuracy worse than the low-accuracy threshold (FR-512). |
| `sourceType` | string | Int | |
 
Display rule: the C2 animates between received positions and never extrapolates beyond the last received position (FR-703 AC 2).
 
### 5.2 `participant.comm-status.v1` (stream `telemetry`)
 
| Field | Type | Description |
|---|---|---|
| `participationId` | uuid | |
| `commStatus` | string | `ok`, `no-comms`, `lost-contact`, `probably-battery-depleted` (FR-511). |
| `lastDataReceivedAt` | time | |
| `sourceFlags` | string[] | Optional: `clock-skew` (FR-507), `mock-location`. |
 
### 5.3 `coverage.updated.v1` (stream `coverage`)
 
| Field | Type | Description |
|---|---|---|
| `upserted` | `CoverageItem[]` | New or recomputed items (recomputation happens on back-fill, FR-607). |
| `removedItemIds` | uuid[] | Items replaced by recomputation. |
| `stats` | `CoverageStats` | Current statistics after this change. |
 
`CoverageItem`: `itemId`, `participationId`, `teamId?`, `taskId?`, `sourceType`, `type` (`area`, future `line`), `depth` (`thorough`, future `shallow`), `quality` (`normal`, `low-accuracy`), `geometry` (GeoJSON Polygon or MultiPolygon), `fromTime`, `toTime`, `elevation?` (reserved, FR-615). All `Pers` except identifiers and enumerations (`Int`).
 
`CoverageStats`: `searchArea { coveredPct, lowAccuracySharePct }`, `tasks[] { taskId, coveredPct, lowAccuracySharePct }`, `isEstimate: true` (FR-605, FR-608, FR-610).
 
### 5.4 `participant.upserted.v1` (stream `operations`, minimal in v0.1)
 
`ParticipantSummary`: `participationId`, `displayName` (Pers), `state` (FR-307 codes), `trustLevel` (`casual`, `trained`, `tl-qualified`), `teamId?`, `isSimulated` (FR-308 AC 3), `taskId?`, `version` (ADR-0015).
 
Phone numbers, qualifications, and other participant details are loaded on selection through a details endpoint (planned), not broadcast (NFR-702).
 
### 5.5 `incident.updated.v1` (stream `operations`, minimal in v0.1)
 
`IncidentSummary`: `incidentId`, `name`, `mode` (`exercise`, `real`), `state`, `subStatus?`, `primaryReferencePoint { lat, lon }`, `searchArea` (GeoJSON), `version`.
 
### 5.6 `stream.resync-required.v1` (stream `control`)
`data`: `{ stream, reasonCode }`. The client reloads that stream's snapshot.
 
### 5.7 Planned (later ICD revisions)
`alert.raised`, `alert.updated`, `task.upserted`, `team.upserted`, `reference-point.upserted`, `log.entry-added`, `subject.updated` (non-sensitive fields only; sensitive fields are fetched from `subject-vault` on demand, FR-1006).
 
---
 
## 6. Sprint 1 Mock Feed
In Sprint 1 there is no backend. The C2 reads a recorded feed:
- A fixture file containing a `snapshots` section (same shapes as section 4) and an ordered list of `LiveMessage` envelopes with relative time offsets.
- A `LiveIncidentFeed` interface in the C2 has two implementations: `MockFeed` (plays the fixture on a timer, deterministic) and `HubFeed` (SignalR + snapshots, Sprint 2).
- Fixtures are validated in CI against the schemas of this ICD, so swapping `MockFeed` for `HubFeed` requires no change in the rest of the C2.
## 7. Open Points
| # | Point | Resolution plan |
|---|---|---|
| ICD2-OP-1 | Position batching window (500 ms) versus smoothness and NFR-101 | Validate in Sprint 1 performance check and Sprint 2 latency test. |
| ICD2-OP-2 | Coverage geometry size per message at growth capacity (NFR-202) | Decide simplification and tiling strategy in the coverage sprint ADR. |
 
