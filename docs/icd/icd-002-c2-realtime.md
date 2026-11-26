# ICD-002: C2 Real-Time Feed
 
| Field | Value |
|---|---|
| Version | Draft v0.5 |
| Date | 2026-11-26 |
| Provider | `realtime-gateway` (live messages); `telemetry`, `coverage`, `operations` (snapshots), through the edge gateway |
| Consumer | C2 web app |
| Spec | `contracts/asyncapi/c2-realtime.v1.yaml` (live messages); snapshot endpoints in the provider specs `contracts/openapi/telemetry.v1.yaml`, `contracts/openapi/coverage.v1.yaml`, `contracts/openapi/operations.v1.yaml`; shared schemas in `contracts/schemas/c2.schema.json` |
| Related | ADR-0005, ADR-0008, ADR-0009, ADR-0018; ICD-003, ICD-004; FR-308, FR-511, FR-512, FR-601–614, FR-702, FR-703, FR-704, FR-708; NFR-101, NFR-104, NFR-105, NFR-702, NFR-801; ADR-0007, ADR-0019, ICD-005 (v0.5) |

### Change Log

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-11-25 | First draft. |
| 0.2 | 2026-11-25 | Sprint 2 planning (all changes additive): merged messages carry `fromSeq` and the gateway flushes pending position batches before other messages of the same stream (§1, §3, §5.1); `subscribeIncident` returns `serverTime` and the client keeps a server-clock offset (§2.1, resolves OQ-014 part 1); client recovery policy (§1.1, resolves OQ-011); `MockFeed` rebases fixture times (§6, resolves OQ-014 part 2); operations-stream producer events defined in ICD-004. |
| 0.3 | 2026-11-26 | Sprint 3 planning (all changes additive): coverage stream served by `coverage` (§1); optional `gaps` in the coverage snapshot (§4) and new message `coverage.gaps.v1` (§5.7, FR-614); raw-track endpoint (§4.2, FR-611); optional `sweepWidthM` on `CoverageItem` and message splitting rule (§5.3, ADR-0018); `serverTime` documented as optional in the v1 schema (§2, resolves OQ-017); fixture `coverage` snapshot stays optional (§6, resolves OQ-008). |
| 0.4 | 2026-11-26 | Clarifications from Sprint 2 implementation (resolves OQ-020, no wire change): the `subscribeIncident` sequences are informational (§2); a stream is unavailable only by its snapshot response (§1.1 rule 4); source-flag changes travel on `participant.comm-status.v1` (§5.2); `reasonCode` catalog of `stream.resync-required.v1` (§5.6). |
| 0.5 | 2026-11-26 | Sprint 4 planning (additive): hub authentication with the Keycloak access token, re-validation, and FR-119 incident visibility (§2.2); connection close with reason `session.revoked` when the user is blocked or loses `c2.view` (§2.2, FR-113 AC 1; resolves OQ-020 (d)); `ICD2-OP-1` closed, 500 ms batching kept (§7, OQ-024). |

The C2 keeps a live picture by loading a **snapshot** per stream and applying **live messages** in sequence. Live delivery is a speed channel; the snapshot is the recovery path (ADR-0005).
 
---
 
## 1. Streams and Sequencing
 
Live data for an incident is divided into **streams**. Each stream has a contiguous sequence number per incident, assigned by the producing service to each event it publishes (ICD-003 and ICD-004 `streamseq`), in the same transaction as the change. The snapshot's `asOfSeq` uses the same sequence.

**Merged messages.** When the gateway merges several producer events into one live message (position batching, §5.1), the message carries `seq` = the highest merged sequence and `fromSeq` = the lowest. A message that carries exactly one event has no `fromSeq` (or `fromSeq` = `seq`).

**Order within a stream.** Before forwarding any non-batched message of a stream (for example `participant.comm-status.v1`), the gateway first sends its pending position batch for that incident, so live messages leave the gateway in ascending sequence order.
 
| Stream | Producer | Content | Introduced |
|---|---|---|---|
| `telemetry` | `telemetry` | Participant positions and communication status | Sprint 2 (mocked in Sprint 1) |
| `coverage` | `coverage` | Coverage changes, coverage statistics, search-area gaps | Sprint 3 (ADR-0018) |
| `operations` | `operations` | Participants, incident state, alerts (minimal subset in v0.1) | Sprint 2 (minimal; mocked in Sprint 1) |
 
**Client algorithm (per stream):**
1. Subscribe to the incident on the hub (section 2) and start buffering live messages.
2. Load the stream snapshot (section 4); it returns `asOfSeq`.
3. Apply buffered and subsequent messages with `seq > asOfSeq`, in order. A merged message whose `fromSeq` ≤ `asOfSeq` < `seq` is applied (its positions are newer or equal; positions are applied latest-by-`deviceTime`).
4. Let `first` = `fromSeq` if present, otherwise `seq`. If `first > lastSeq + 1` (gap), or a `stream.resync-required` message arrives, repeat from step 2 for that stream. A message with `seq ≤ lastSeq` is a duplicate and is ignored.

### 1.1 Client Recovery Policy

Client behavior (not a wire contract), recorded so that every C2 implementation behaves the same (resolves OQ-011):

1. **Resync limit.** After 3 consecutive resyncs of a stream that still end in a gap, the stream becomes `failed`. A failed snapshot load also makes the stream `failed`.
2. **Retry.** A `failed` stream is retried automatically with exponential backoff: first retry after 1 s, doubling each attempt, capped at 30 s, with ±20% jitter. A successful snapshot load resets the backoff.
3. **Hub connection.** A lost hub connection is re-established with the same backoff. After reconnection the client subscribes again and resyncs every stream (section 1 steps 1–3). Together with rule 2 this meets NFR-801 (reconnection within 30 s of the component's recovery).
4. **Unavailable streams.** A stream the provider does not serve yet (its snapshot returns `503` with `reasonCode` `stream.unavailable`) is `unavailable`. The snapshot response is the only signal: a sequence `0` in the `subscribeIncident` result does not mean unavailable (§2). The messages of an unavailable stream are ignored, and it is not retried until the next hub (re)subscription.
5. **Unknown message types** advance the stream sequence and change nothing (section 6).
6. **Health indication.** The C2 shows the operator a connection/stream-health indication whenever the hub is disconnected or any served stream is resyncing or `failed`, so a stale picture is never presented as live.
## 2. Hub
 
| Item | Value |
|---|---|
| Endpoint | `/hubs/c2` (SignalR, WebSocket transport) |
| Authentication | Bearer access token (ADR-0007) |
| Authorization | `c2.view` (FR-701); incident visibility per FR-119 |
 
**Client → server methods**
 
| Method | Arguments | Returns | Notes |
|---|---|---|---|
| `subscribeIncident` | `incidentId` | `{ streams: { telemetry: seq, coverage: seq, operations: seq }, serverTime }` (current sequence per stream; `serverTime` in strict form) | Adds the connection to the incident's C2 group. Rejected without `c2.view`. The returned sequences are **informational**: the gateway is stateless (ADR-0005) and returns the highest sequence per stream it has seen since it started, `0` before that. Clients sequence from the snapshot `asOfSeq` only (§1), never from this result (v0.4, OQ-020). `serverTime` added in v0.2. It is **optional in the v1 schema** (a new required property would break ADR-0004 additivity); every v0.2+ server sends it, and a client that receives no `serverTime` uses offset 0 (§2.1). It becomes required in v2 (resolves OQ-017). |
| `unsubscribeIncident` | `incidentId` | — | |
 
**Server → client method**
 
| Method | Argument |
|---|---|
| `onMessage` | `LiveMessage` envelope (section 3) |

### 2.1 Server Clock at the C2

Displayed durations based on server times ("time since last update", FR-511 AC 5, FR-704, FR-308) use the server clock, not the C2 clock (resolves OQ-014 part 1):

1. At each subscription, the client computes `offset = serverTime − (local time at the midpoint of the call)`.
2. The client may refine the offset from the `time` of live messages: when a message's `time` is later than the current estimate of server time, the estimate moves forward to it (message `time` is a lower bound of server time on arrival).
3. Durations are computed as `(local time + offset) − receivedAt` (or `lastDataReceivedAt`), and never shown as negative.
 
### 2.2 Authentication, Visibility, and Revocation (v0.5)

1. **Token.** The client passes the Keycloak access token with the SignalR `accessTokenFactory` (sent as the `access_token` query parameter on the WebSocket upgrade, because browsers cannot set headers there). The gateway validates it like every service (`libs/authorization`, ICD-005 §3). The edge gateway never logs the query string (NFR-602).
2. **Expiry.** The token is checked at connection time. An established connection stays open past the token's expiry; the client refreshes its token and, on every reconnect, presents the fresh one. Revocation does not wait for expiry (rule 4).
3. **Visibility (FR-119).** `subscribeIncident` requires `c2.view` and an existing incident; a user with a C2 role may subscribe to every incident without assignment (FR-119 AC 1). Rejections are hub errors with `reasonCode` `auth.capability-missing` or `incident.not-found`. The checks run again on every (re)subscription.
4. **Revocation.** When the gateway receives `sar.identity.user-blocked.v1`, or a `UserAuthState` in which the user no longer holds `c2.view`, it closes every connection of that user within 1 s with a SignalR close error whose message is the code `session.revoked` (open catalog). The client must not reconnect automatically after `session.revoked`; it goes to the login page and shows the general notice (FR-113 AC 2).
5. Revocation affects only that user's connections (FR-113 AC 1: other users unaffected).

## 3. `LiveMessage` Envelope

Req. column rule (all tables of this ICD): a field that is not marked optional is required.

| Field | Type | Req. | Description |
|---|---|---|---|
| `type` | string | Yes | Message type with version, for example `participant.positions.v1`. |
| `incidentId` | uuid | Yes | |
| `stream` | string | Yes | `telemetry`, `coverage`, `operations`, or `control`. |
| `seq` | int64 | Optional | Contiguous per (incident, stream). Absent for `control`, required for the other streams. For a merged message: the highest merged sequence (section 1). |
| `fromSeq` | int64 | Optional | Lowest producer sequence merged into this message (section 1). Only on merged messages; `fromSeq` ≤ `seq`. Added in v0.2. |
| `time` | time | Yes | Server time the message was produced (strict form, README "Time"). |
| `data` | object | Yes | Type-specific payload. |

## 4. Snapshot Endpoints

Each provider owns the OpenAPI spec of its snapshot endpoint (contract-first); the response schemas are shared in `contracts/schemas/c2.schema.json`.

| Stream | Endpoint (via edge gateway) | Response | Spec |
|---|---|---|---|
| `telemetry` | `GET /v1/c2/incidents/{incidentId}/telemetry-snapshot` | `{ asOfSeq, participants: [TelemetrySnapshotItem] }` | `telemetry.v1.yaml` |
| `coverage` | `GET /v1/c2/incidents/{incidentId}/coverage-snapshot` | `{ asOfSeq, items: [CoverageItem], stats: CoverageStats, gaps? }` | `coverage.v1.yaml` |
| `operations` | `GET /v1/c2/incidents/{incidentId}/operations-snapshot` | `{ asOfSeq, incident: IncidentSummary, participants: [ParticipantSummary] }` | `operations.v1.yaml` |

All snapshot response fields (`asOfSeq`, `participants`, `items`, `stats`, `incident`) are required. `gaps` (coverage snapshot, added in v0.3) is optional: the `CoverageGaps` object of §5.7, omitted until the first gaps computation of the incident.

### 4.1 `TelemetrySnapshotItem`

The item mirrors the live split between `participant.positions.v1` (section 5.1) and `participant.comm-status.v1` (section 5.2): it nests the position instead of flattening it.

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participationId` | uuid | Yes | Int | |
| `commStatus` | string | Yes | Int | As in section 5.2. |
| `lastDataReceivedAt` | time | Optional | Int | Absent until the first data was received. |
| `sourceFlags` | string[] | Optional | Int | As in section 5.2. |
| `position` | `ParticipantPosition` | Optional | Pers | Omitted until a first position has been accepted. |

Raw tracks (FR-611) are loaded on demand through the endpoint in §4.2, not through the live feed.

### 4.2 Raw Tracks (FR-611, FR-603 AC 3, FR-604 AC 2)

Added in v0.3. Provider: `coverage` (it owns the exclusion statuses, ADR-0018 rule 16). Spec: `coverage.v1.yaml`. Capability: `c2.view`.

`GET /v1/c2/incidents/{incidentId}/tracks?participationId={id}&fromTime={time}`

| Parameter | Req. | Description |
|---|---|---|
| `participationId` | Optional, repeatable | Limits the result to these participations; all participations of the incident when absent. |
| `fromTime` | Optional | Only points with `deviceTime` ≥ `fromTime` (input form, README "Time"). Used for incremental refresh. |

Response `{ tracks: [ParticipantTrack], nextFromTime }`. `nextFromTime` (strict form) is the value to pass as `fromTime` on the next refresh: the server sets it early enough that points whose status may still change (ADR-0018 rules 3 and 8) are returned again. On refresh, the client replaces its stored points with `deviceTime` ≥ `fromTime`. Back-filled reports older than `fromTime` are not returned by an incremental refresh, so the client also does a full load (no `fromTime`) every 60 s while the view is on. Coverage itself is always corrected live (FR-607).

`ParticipantTrack`: `{ participationId, points: [TrackPoint] }`, points in ascending `deviceTime`.

`TrackPoint`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `lat`, `lon` | number | Yes | Pers | |
| `deviceTime` | time | Yes | Int | |
| `horizontalAccuracyM` | number | Yes | Int | |
| `status` | string | Yes | Int | `used`, `low-accuracy`, `excluded-accuracy`, `excluded-jump`, `outside-window` (ADR-0018 rule 2). Open catalog. |
| `segmentFromPrevious` | string | Optional | Int | Status of the segment from the previous kept point: `coverage`, `gap`, `over-foot-speed` (ADR-0018 rule 4). Absent on the first kept point and on excluded points. |

Client rule (MVP): the raw-track view is loaded when its toggle is turned on and refreshed every 10 s while it stays on. It shows flagged points and segments distinctly.

## 5. Message Types

### 5.1 `participant.positions.v1` (stream `telemetry`)
Batched: the gateway sends at most one message per incident every 500 ms, containing the latest position per participation (by `deviceTime`) from the producer events received in that window (supports NFR-101 and NFR-106). The message carries `seq` and `fromSeq` of the merged events (section 1). A pending batch is flushed early when another message of the `telemetry` stream must be sent. `data`: `{ items: ParticipantPosition[] }` (required, at least one item).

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

Source-flag changes (ICD-003 §3.3) have no live message of their own. The gateway keeps the last known comm status and active flags per participation in memory: when the comm status is known, a flag change is sent as `participant.comm-status.v1` with the full current `sourceFlags`; otherwise (for example right after a gateway restart) the event is absorbed and the next message of the stream covers its sequence with `fromSeq` (§1), so the client sees no false gap. The telemetry snapshot always carries the current flags (§4.1). Documented in v0.4 (OQ-020); a self-contained flag event is ICD3-OP-1.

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
| `geometry` | GeoJSON Polygon or MultiPolygon | Yes | Pers | Simplified for transport (ADR-0018 rule 15). |
| `fromTime`, `toTime` | time | Yes | Int | |
| `elevation` | object | Optional | Pers | Reserved (FR-615). |
| `sweepWidthM` | number | Optional | Int | Largest sweep width used in the item (FR-612). Added in v0.3. |

Item lifecycle: the client keeps items by `itemId`. An upserted item replaces the stored item with the same id (items grow while their time bucket is current, and are recomputed on back-fill, FR-607). Producer event: `sar.coverage.updated.v1` (ICD-003 §3.6). One change of the producer may be split into several messages, each with its own `seq` and the current `stats` (ADR-0018 rule 14).

`CoverageStats` (always an estimate, FR-605, FR-608, FR-610):

| Field | Type | Req. | Description |
|---|---|---|---|
| `searchArea` | `{ coveredPct, lowAccuracySharePct }` | Yes | Both fields required. |
| `tasks` | `[{ taskId, coveredPct, lowAccuracySharePct }]` | Yes | All fields of an entry required. |
| `isEstimate` | boolean | Yes | Always `true`. |

### 5.4 `participant.upserted.v1` (stream `operations`, minimal in v0.1)

`data`: `ParticipantSummary`. Producer event: `sar.operations.participation-upserted.v1` (ICD-004 §2.3). Phone numbers, qualifications, and other participant details are loaded on selection through a details endpoint (planned), not broadcast (NFR-702).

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

`data`: `IncidentSummary`. Producer event: `sar.operations.incident-updated.v1` (ICD-004 §2.2).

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
| `reasonCode` | string | Yes | Open catalog (v0.4). `stream.gap-detected`: the gateway detected a skipped producer sequence, or its bus consumer started or restarted, so it may have missed messages of that stream. Clients handle every code the same way (reload the snapshot). |

### 5.7 `coverage.gaps.v1` (stream `coverage`)

Added in v0.3 (FR-614). Producer event: `sar.coverage.gaps-updated.v1` (ICD-003 §3.7). Sent when the uncovered part of the search area changed, at most once every 5 s per incident. `data`: `CoverageGaps`.

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `uncovered` | GeoJSON Polygon or MultiPolygon | Optional | Pers | Search area minus all coverage, simplified (ADR-0018 rule 12). Absent when the whole search area is covered. |
| `computedAt` | time | Yes | Int | |
| `isEstimate` | boolean | Yes | Int | Always `true` (FR-610). |

A client that does not know this type ignores it (§1.1 rule 5).

### 5.8 Planned (later ICD revisions)
`alert.raised`, `alert.updated`, `task.upserted`, `team.upserted`, `reference-point.upserted`, `log.entry-added`, `subject.updated` (non-sensitive fields only; sensitive fields are fetched from `subject-vault` on demand, FR-1006).

---

## 6. Sprint 1 Mock Feed
In Sprint 1 there is no backend. The C2 reads a recorded feed:
- A fixture file (`MockFixture`, table below) containing a `snapshots` section (same shapes as section 4) and an ordered list of `LiveMessage` envelopes with relative time offsets.
- A `LiveIncidentFeed` interface in the C2 has two implementations: `MockFeed` (plays the fixture on a timer, deterministic) and `HubFeed` (SignalR + snapshots, Sprint 2).
- Fixtures are validated in CI against the schemas of this ICD, so swapping `MockFeed` for `HubFeed` requires no change in the rest of the C2.
- **Time rebasing (v0.2, resolves OQ-014 part 2):** at playback start, `MockFeed` shifts every time value in the fixture (snapshots and messages) by `playbackStart − T0`, where `T0` is the `time` of the first message (or, for a fixture without messages, the latest time in its snapshots). Relative timing is preserved, playback stays deterministic, and `MockFeed` reports `serverTime` = local time (offset 0, section 2.1).

`MockFixture`:

| Field | Type | Req. | Description |
|---|---|---|---|
| `fixtureVersion` | string | Yes | `"1"`. |
| `incidentId` | uuid | Yes | |
| `snapshots` | object | Yes | `telemetry` (Yes), `operations` (Yes), `coverage` (Optional): snapshot bodies of section 4. A fixture without a `coverage` snapshot makes the coverage stream `unavailable` in `MockFeed` (§1.1 rule 4); a fixture may contain one (resolves OQ-008). |
| `messages` | array | Yes | Items in play order. |
| `messages[].offsetMs` | int ≥ 0 | Yes | Milliseconds from playback start. |
| `messages[].message` | `LiveMessage` | Yes | One of the known Sprint 1 types (section 5); real clients ignore unknown types. |

## 7. Open Points
| # | Point | Resolution plan |
|---|---|---|
| ICD2-OP-1 | Position batching window (500 ms) versus smoothness and NFR-101 | **Closed** 2026-11-26 (OQ-024, Sprint 4 planning): S2-21 measured p95 = 946 ms at 500 ms batching against NFR-101 (2 s); the 500 ms window is kept (`docs/performance/c2-latency.md`). |
| ICD2-OP-2 | Coverage geometry size per message at growth capacity (NFR-202) | Resolved for MVP capacity by ADR-0018 rules 14–15. Growth capacity: revisit trigger in ADR-0018 Consequences (DD-3b). |
