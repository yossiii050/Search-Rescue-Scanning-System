# ADR-0005: Real-Time Communication: HTTPS Uplink, SignalR Push, Durable Per-Recipient Delivery

| Field   | Value                                                                                                                                                          |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted**                                                                                                                                                   |
| Date    | 2026-11-25                                                                                                                                                     |
| Decider | Yossi (Product Owner)                                                                                                                                          |
| Related | ADR-0002, ADR-0003, ADR-0004; vision CON-6; FR-317, FR-505, FR-508, FR-509, FR-708, FR-1005, FR-1008, FR-1012; NFR-101–104, NFR-202, NFR-303, NFR-305, NFR-702 |

## Context

- Field to server: routine telemetry must upload in batches from background mode and survive connectivity loss (FR-504, FR-505). Priority events must be sent immediately, retried until confirmed, and survive restarts (FR-508, NFR-303).
- Server to C2: live positions within 2 s (NFR-101), state propagation within 2 s (NFR-104), shared real-time state without refresh (FR-708).
- Server to field: critical messages within 5 s to connected devices (NFR-103), queued for disconnected devices and delivered before any other incident data on reconnection (FR-509), with pending / delivered / acknowledged status per recipient. The disconnect purge must work for devices that were offline (FR-1008, FR-1012).
- CON-6: the iOS app is signed with a free Apple ID, which (to be verified in the mobile sprint) does not allow push notifications through APNs. Server-to-field delivery cannot depend on OS push.
- Per-recipient data filtering (FR-1005, NFR-702) and scale-out (NFR-202).

## Options (server-to-client push)

The field-to-server direction follows directly from the requirements and is not an option set: HTTPS POST for both channels (see Decision).

| Option                                   | Pros                                                                                                                | Cons                                                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| A. ASP.NET Core SignalR                  | Part of .NET; official JS/TS client (works in Safari); groups, heartbeats, reconnect built in; optional MessagePack | Mobile client depends on the chosen framework (community libraries for Dart/Swift); fallback: raw WebSocket transport, or polling with piggyback |
| B. Raw WebSockets with a custom protocol | Full control; any client                                                                                            | Reconnect, groups, heartbeats, and auth must be built from scratch                                                                               |
| C. Server-Sent Events + REST commands    | Simple; HTTP-based; built-in resume with `Last-Event-ID`                                                            | One-way; less standard mobile support                                                                                                            |

## Decision

**Option A: SignalR for push, under the principle that SignalR is a speed channel, not a reliability channel.**

### Field → server

1. **Routine telemetry:** HTTPS `POST` of batches to `telemetry` (gzip allowed, ADR-0004). The response carries an acknowledgement watermark and a **downlink** section (see 5).
2. **Priority events** (SOS, Subject found, Critical finding, Battery critical, Check-out, false-alarm cancel, message acknowledgements): HTTPS `POST` sent immediately, with a client-generated idempotency key, persisted on the device and retried until the server confirms (NFR-303).

### Server → C2

3. The C2 web app connects to `realtime-gateway` over SignalR (WebSocket transport). Groups: `incident:{id}:c2`. On connect or reconnect, the client loads a **snapshot** through REST, then applies **deltas** that carry a per-incident sequence number; a gap in sequence triggers a new snapshot.

### Server → field

4. While the app is running, the field app connects to SignalR. Groups: `incident:{id}:participant:{pid}` and, for Team Leaders, `incident:{id}:team:{teamId}`.
5. **Durable delivery, independent of the socket.** Every critical C2-to-field message (broadcast, disconnect, removal, purge instruction) is stored in a **per-recipient queue with a sequence number** before it is sent. It reaches the device through whichever path comes first:
   - SignalR push, when connected;
   - the **downlink** section of every telemetry upload response (uploads occur every interval while Scanning or under safety tracking);
   - an explicit **pull** on (re)connection, which the client performs **before** requesting any other incident data (FR-509 AC2, FR-1012).
6. The device acknowledges by `POST` with the highest sequence number processed. C2 sees pending / delivered / acknowledged per recipient (FR-509 AC3).

### Filtering and scale-out

7. `realtime-gateway` subscribes to NATS (ADR-0003) and applies **per-recipient filtering** before sending (FR-1005, NFR-702). A field participant never joins a group whose content exceeds their permissions.
8. Every gateway instance subscribes to NATS independently and serves its own connections, so **no SignalR backplane** (Redis or similar) is needed for scale-out.
9. Real-time message schemas are part of the AsyncAPI contracts (ADR-0004).

## Consequences

- Reliability requirements (FR-509, FR-1012, NFR-303) are met even without OS push and when sockets are dropped by the OS in background.
- The worst-case delivery delay to a disconnected-but-scanning device is one upload interval, plus the time until connectivity returns.
- The mobile framework ADR must evaluate SignalR client availability; if none is suitable, the field app uses the downlink and pull paths only, which remain fully correct.
- Optional future addition: OS push (FCM on Android; APNs once a paid Apple account exists) as a wake-up hint only. It never carries data.
- `realtime-gateway` holds no durable state. Per-recipient queues live in `operations`.
