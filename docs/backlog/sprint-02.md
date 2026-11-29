# Sprint 2: Same Map, Live (Simulator → Backend → C2)

| Field   | Value                                                                                                                                                                                                                       |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version | v1.0 (planning decisions D1–D7 approved by the Product Owner, 2026-11-25)                                                                                                                                                   |
| Date    | 2026-11-25                                                                                                                                                                                                                  |
| Related | `docs/backlog/epics.md` §3, `docs/backlog/sprint-01.md`, `docs/open-questions.md`, ADR-0002, ADR-0003, ADR-0005, ADR-0007, ADR-0011, ADR-0012, ADR-0013, ICD-001, ICD-002, ICD-003, ICD-004 (new, planning deliverable P-1) |

## 1. Sprint Goal

The Sprint 1 C2 map shows the same kind of simulated searchers **live**. The path is: `simulator` → `telemetry` (ICD-001) → NATS JetStream (ICD-003) → `realtime-gateway` (ICD-002, SignalR, 500 ms position batches) → C2 `HubFeed`, through the `edge-gateway`. A minimal Exercise incident and the simulated participations come from `operations` (ICD-004). Communication status (`no-comms`, `lost-contact`) is computed by the server. Swapping `MockFeed` for `HubFeed` changes nothing in the C2 outside `live-feed`.

This is the first sprint with .NET code. It also lays the shared backend foundation (hosting defaults, messaging with outbox, authorization library) used by every later service.

## 2. Planning Decisions (Product Owner)

Already decided by the Product Owner (recorded from the Claude Code planning session, 2026-11-25):

- **PD-1:** Authorization uses the shared capability library (ADR-0013) with a development-only identity provider, replaced by `identity` and Keycloak in Sprint 4.
- **PD-2:** S1-13 (mobile spike) and S1-14 (Sprint 1 demo runbook) carry over as parallel, non-blocking tasks.
- **PD-3:** DD-4 is resolved only partially in this sprint: `/hubs/field` stays deferred.

Decided in this planning session (the Product Owner delegated D1–D7 to the architect and accepted the recommendations, 2026-11-25):

| #   | Decision                                                                                                                                                                                                                                                                  | Decision taken                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Why                                                                                                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **DD-4 scope.** PD-3 says "open-incident events only". That is not enough: `telemetry` needs the participation-to-incident mapping and collection windows (ICD-003 §4, FR-515, FR-516), and the operations snapshot and stream need participants (ICD-002 §4, §5.4).      | ICD-004 covers `sar.operations.incident-updated.v1` and `sar.operations.participation-upserted.v1` (state, `isSimulated`, timestamps of state changes), plus a minimal `operations` REST API: open an Exercise incident, create a simulated participation, change its state. `/hubs/field` stays deferred (DD-4 split into DD-4a, resolved, and DD-4b, deferred).                                                                                                  | Without participation events, `telemetry` cannot apply ICD-001 §2.3 rule 3 without a synchronous call (forbidden by NFR-803 and ADR-0002 rule 2). ADR-0011 §4 requires the simulator to create participations through the public `operations` API. |
| D2  | **Sequence numbers versus 500 ms batching.** ICD-002 §1 says the producing service assigns a contiguous `seq`, and §5.1 says the gateway merges positions from several producer events into one message. Merging N events into one message creates a false gap at the C2. | Additive ICD-002 change (v0.2): the producer assigns `seq` per event. A merged `participant.positions.v1` message carries `seq` = the highest merged sequence plus an optional `fromSeq` = the lowest. The client detects a gap only if `fromSeq` (or `seq` when absent) > `lastSeq + 1`. The gateway flushes its pending position batch before forwarding any other message of the same stream (for example `participant.comm-status.v1`), so order is preserved. | Keeps the gateway stateless (ADR-0005) and keeps snapshots (`asOfSeq`, served by the producer) consistent with live messages. The alternative, gateway-assigned sequences, breaks on every gateway restart and cannot match a producer snapshot.   |
| D3  | **OQ-014: server time at the C2.**                                                                                                                                                                                                                                        | Additive ICD-002 change: `subscribeIncident` returns `serverTime`. The C2 computes a clock offset at subscription and refines it from the `time` of live messages. "Time since last update" uses C2 time plus the offset. `MockFeed` rebases fixture times to the playback start.                                                                                                                                                                                  | One clear source of server time; the demo shows correct values with any fixture.                                                                                                                                                                   |
| D4  | **OQ-011: retry policy for `failed` streams.**                                                                                                                                                                                                                            | Keep the Sprint 1 client rules (3 resync attempts, then `failed`). With `HubFeed`: automatic retry of `failed` streams and of the hub connection with exponential backoff (1 s doubling, 30 s cap, ±20% jitter), and a small connection/stream-health indicator in the C2 header.                                                                                                                                                                                  | NFR-801 requires automatic reconnection within 30 s of recovery; the operator must see when the picture is stale.                                                                                                                                  |
| D5  | **Development identity provider (PD-1 details).**                                                                                                                                                                                                                         | A development-only authentication handler in `libs/authorization` that maps a configured dev principal (and the simulator client) to configured capabilities. Services still check capabilities on every protected endpoint (ADR-0013). The handler refuses to start outside the `Development` environment. Recorded in architecture §10 as a temporary measure until Sprint 4; ADR-0007 is unchanged.                                                             | Code written now stays correct when Keycloak arrives; only the authentication handler is replaced.                                                                                                                                                 |
| D6  | **Edge gateway in this sprint.**                                                                                                                                                                                                                                          | Minimal `edge-gateway` (YARP): routing to the three snapshot providers and the hub, CORS for the C2 origin. TLS and rate limiting stay for later.                                                                                                                                                                                                                                                                                                                  | Architecture §5: browser clients reach services only through the edge gateway; the C2 then has one origin.                                                                                                                                         |
| D7  | **Incident creation for the demo.** No C2 screen opens incidents yet (Sprint 5).                                                                                                                                                                                          | `operations` exposes the real `POST /v1/incidents` (FR-201 subset, Exercise only by configuration, FR-202 AC 1). A demo script calls it. No seeding inside the service.                                                                                                                                                                                                                                                                                            | Uses the real contract instead of a test-only path that would have to be removed later.                                                                                                                                                            |

OQ-011 and OQ-014 are resolved by D4 and D3; OQ-015 (D2) and OQ-016 (D1) record the two gaps found in planning. OQ-008, OQ-009, OQ-010, and OQ-013 are not affected by this sprint and stay open. OQ-010's implemented behavior must be kept by `HubFeed` (S2-19 AC 4).

## 3. Planning Deliverables (produced in the architecture workspace before execution)

Written in the architecture workspace and committed together with this file, before any S2 task starts.

- **P-1: ICD-004 `operations` events and minimal API** (D1, D7): `docs/icd/icd-004-operations-events-and-api.md`; ICD README index updated.
- **P-2: ICD-002 v0.2** (D2, D3): `fromSeq`, flush-before-forward rule, `serverTime` in `subscribeIncident`.
- **P-3: Document updates:** `open-questions.md` (OQ-011, OQ-014 resolved; OQ-015, OQ-016 added and resolved), `architecture.md` v0.9.2 (§6.7, §10 development authentication, §14 DD-4a/DD-4b), `icd/README.md` (ICD-004, ICD-002 v0.2), `epics.md` (S0-04 note, Sprint 2 row).

## 4. Demo Script

1. `docker compose --profile services up`. Run the demo script: it opens an Exercise incident through `operations`.
2. Open the C2 in Chrome with the live feed selected. The incident loads with the EXERCISE banner, the search area, and no participants.
3. Start a seeded simulator run with 30–50 searchers. They appear in the list (marked simulated) and move live on the map.
4. Pause one simulated searcher's uplink. Its status changes to No comms after T1 and to Lost contact after T2 (NFR-402 defaults); resume it and the status clears.
5. Restart `realtime-gateway`. The C2 shows a stale-connection indication, reconnects within 30 s, resyncs from snapshots, and shows no duplicated or missing searchers.
6. Stop NATS for a minute. Simulator uploads are still acknowledged; after NATS returns, the outbox drains and the map catches up.
7. Show the NFR-101 latency measurement and the spike report (if S2-21 is complete).

## 5. Out of Scope

Keycloak and `identity` (Sprint 4); `coverage` (Sprint 3); priority events, downlink messages, and `/hubs/field` (alerts sprint, DD-4b); incident editing and closing, teams, tasks (Sprints 5–6); subjects and `subject-vault`; TLS and rate limiting at the edge gateway; mobile app (except the spike). The batch response always returns an empty downlink message list; its `collection` mode comes from the participation read model.

## 6. Tasks

Every task is one GitHub issue, executed in dependency order by the agent named in section 7 (Claude Code or Antigravity).

### 6.0 Process

**S2-00: Agent-neutral repository rules.** Owner: repo.
Move the agent-independent content of `CLAUDE.md` (project summary, documentation-is-the-spec, rules 1–7, Definition of Done, conventions, workflow, commands) into a root `AGENTS.md`, read by Antigravity and other agents. `CLAUDE.md` keeps only Claude Code specifics (subagents, slash commands, hooks) and imports `AGENTS.md`. Add to `AGENTS.md` what Claude Code gets from hooks and skills: run the formatters before committing (`dotnet format`, Prettier), the `/start-task` steps in prose, and "never push to `main`; open a PR and stop". Update the "Current work" pointer to `sprint-02.md`.

- AC: 1. No rule exists in only one of the two files. 2. Claude Code still loads all rules (`CLAUDE.md` imports `AGENTS.md`). 3. An Antigravity session in the repository root lists `AGENTS.md` among its active rules.
- Dependencies: none. Must be merged before any task is given to Antigravity.

### 6.1 Contracts and foundation

**S2-01: Contract specs for ICD-004 and ICD-002 v0.2.** Owner: `contracts`, `packages/contracts`.
Add the minimal `operations` endpoints to `operations.v1.yaml`; add `contracts/asyncapi/bus-operations.v1.yaml` for the `sar.operations.*` events; add `fromSeq` and `serverTime` to `c2-realtime.v1.yaml`; regenerate TypeScript types; add examples (valid and invalid).

- AC: 1. All specs pass lint, classification, and breaking-change checks (changes to existing specs are additive). 2. Every new example validates, and every `.invalid` example fails. 3. Generated TS types are updated by script.
- Dependencies: P-1, P-2.

**S2-02: .NET conventions document.** Owner: `docs/conventions`.
Write `docs/conventions/dotnet.md`: service folder layout (API, application, domain, infrastructure projects; tests per project), minimal APIs, configuration and options, EF Core with Npgsql and migrations per service, error model (RFC 9457 plus reason codes), logging and OpenTelemetry, testing stack (xUnit, Testcontainers for PostgreSQL and NATS, architecture tests), and contract code generation approach.

- AC: 1. Approved by the Product Owner. 2. Each automatable rule names its check (analyzer, architecture test, or CI step).
- Dependencies: none.

**S2-03: Service defaults library and service template.** Owner: `libs/hosting`.
Shared hosting defaults: OpenTelemetry (logs, traces, metrics to OTLP), health endpoints (live, ready), Problem Details, configuration validation at startup. A `Dockerfile` template and a reference "hello" service built with them, wired into the `_dotnet-service.yml` CI workflow.

- AC: 1. The reference service builds, tests, and builds its Docker image in CI. 2. Its traces appear in the Aspire Dashboard from the `infra` profile. 3. Missing required configuration fails startup with a clear error.
- Dependencies: S2-02.

**S2-04: .NET contract code generation.** Owner: `libs/contracts`.
Generate .NET models (and server/client stubs where the convention says so) from `contracts/openapi/*.yaml`, `contracts/asyncapi/*.yaml`, and `contracts/schemas/`. Generation is a script and runs in CI; generated code is not hand-edited.

- AC: 1. A CI check fails if generated code is out of date. 2. Round-trip test: every valid example in `contracts/examples/` deserializes and serializes back to an equivalent document. 3. Time fields follow the lenient-input, strict-output rule (OQ-007): a 7-digit `+00:00` input is normalized to UTC milliseconds.
- Dependencies: S2-01, S2-02.

**S2-05: Messaging library: event bus over NATS JetStream.** Owner: `libs/messaging`.
`IEventBus` (ADR-0003): CloudEvents-style envelope (ICD-003 §1), `Nats-Msg-Id` from the event `id`, stream and subject configuration, durable consumers, an idempotent-consumer helper (processed-event store by `id`).

- AC: 1. Integration test (Testcontainers NATS): a published event is consumed once even when published twice with the same `id`. 2. A consumer restart resumes from its last acknowledged position. 3. No service code references the NATS client directly (architecture test).
- Dependencies: S2-03.

**S2-06: Messaging library: transactional outbox.** Owner: `libs/messaging`.
Outbox table written in the same EF Core transaction as the state change; background relay publishing through `IEventBus`; retry with backoff while NATS is unavailable; ordering preserved per aggregate.

- AC: 1. Integration test: a rolled-back transaction publishes nothing. 2. With NATS stopped, commits succeed and events are published after NATS returns (NFR-803). 3. Killing the process between commit and publish loses no event.
- Dependencies: S2-05.

**S2-07: Authorization library and development identity provider.** Owner: `libs/authorization`.
Capability catalog (from SRS Appendix A, initial subset: `incidents.create`, `c2.view`, `participants.view`, `simulation.manage`, `scan.operate`), bundle configuration, evaluator with scope qualifier `E` (Exercise-only), endpoint and hub-method helpers. Development authentication handler per D5.

- AC: 1. Unit tests: capability granted, denied, and Exercise-only scope. 2. Code never checks role names (architecture test). 3. The service refuses to start when the development handler is enabled outside `Development`. 4. Denials are logged as security events (NFR-605, basic form).
- Dependencies: S2-03.

### 6.2 Backend services

**S2-08: `operations`: service skeleton and Incident module (minimal).** Owner: `services/operations`.
Modular structure per ADR-0002 (Incident and Participation projects, architecture tests from the first commit), own database. `POST /v1/incidents` (FR-201 subset: name, primary reference point; default search-area radius, FR-207 AC 1; mode Exercise only by configuration, FR-202 AC 1). Publishes `incident-updated` via the outbox; serves the incident part of the operations snapshot with `asOfSeq` (ICD-002 §4).

- AC: 1. A request without a name or reference point is rejected with a reason code (FR-201 AC 2). 2. Creating a Real incident is rejected under v1 configuration (FR-202 AC 1). 3. The snapshot validates against `operations.v1.yaml`. 4. An architecture test fails if the Participation module accesses Incident tables. 5. Integration tests run against PostgreSQL and NATS containers.
- Dependencies: S2-01, S2-04, S2-06, S2-07.

**S2-09: `operations`: Participation module (simulated participations).** Owner: `services/operations`.
Create a simulated participation in an Exercise incident (Trained, marked simulated, FR-513 AC 3 and AC 5); state transitions Joined ↔ Scanning ↔ Paused and → Checked out (FR-307 subset, other transitions rejected); optimistic concurrency per ADR-0015; publishes `participation-upserted`; participants in the operations snapshot and as `participant.upserted.v1` on the operations stream.

- AC: 1. Creating a participation in a Real incident is rejected (FR-513 AC 1). 2. Disallowed transitions are rejected (FR-307 AC 2). 3. A stale version is rejected with 409. 4. Events validate against `bus-operations.v1.yaml`.
- Dependencies: S2-08.

**S2-10: `telemetry`: service skeleton and participation read model.** Owner: `services/telemetry`.
Own database; consumes `sar.operations.*` events into a local read model of participations and their collection windows (FR-515, FR-516, ICD-003 §4); per-incident settings (T1, T2, upload interval, low-accuracy threshold) from the incident events, with NFR-402 defaults.

- AC: 1. The read model is rebuilt correctly after a consumer restart. 2. Out-of-order or duplicate events do not corrupt it (idempotency by event `id`, version checks). 3. `telemetry` starts and serves requests while NATS is down (NFR-803).
- Dependencies: S2-04, S2-06, S2-09 (event contract only; tests use published examples).

**S2-11: `telemetry`: routine batch ingestion.** Owner: `services/telemetry`.
`POST /v1/telemetry/batches` per ICD-001 §2: authorization (`scan.operate` on an owned participation, or the simulator client for a simulated participation of an Exercise incident), schema validation, semantic rejection with reason codes (§2.5), collection-window check, deduplication by `(sourceId, seq)` and `batchId`, storage with device time and receive time, outbox event `reports-accepted` in the same transaction, `200` only after commit; downlink object with empty messages and the current `collection` mode.

- AC: 1. FR-502 AC 1–3, FR-506 AC 1, FR-516 AC 1–2 covered by tests. 2. A repeated `batchId` returns the original result. 3. Killing the service right after a `200` loses nothing (NFR-802 AC 1, integration test). 4. A phone-shaped and a simulator-shaped batch with identical reports produce identical stored data and events (FR-501 AC 2).
- Dependencies: S2-10.

**S2-12: `telemetry`: communication status, flags, and telemetry stream.** Owner: `services/telemetry`.
Communication status from receive time of the latest data (FR-511 AC 1, 4; `probably-battery-depleted` is out of scope until priority events exist); clock-skew flag (FR-507); low-accuracy flag (FR-512); per-incident telemetry stream sequence assigned at commit; events `comm-status-changed` and `source-flagged`; `GET .../telemetry-snapshot` with `asOfSeq` consistent with published sequences. The status timer uses an injected `TimeProvider`.

- AC: 1. With a fake clock: no data for > T1 → `no-comms`, > T2 → `lost-contact`, new data → `ok`. 2. Snapshot `asOfSeq` equals the highest sequence committed before the snapshot was read. 3. Sequences are contiguous per incident across a service restart. 4. A participant is never removed automatically (FR-511).
- Dependencies: S2-11.

**S2-13: `simulator`: simulation core.** Owner: `simulator`.
Simulated source implementing the scanner contract only through the generated ICD-001 client: random-walk-in-area movement model (`IMovementModel`), walking speeds, configurable sampling and upload intervals, per-source sequence numbers, seeded randomness, injected `TimeProvider` (ADR-0011 §4). Developed against a contract mock; does not depend on `telemetry` code.

- AC: 1. Same seed and configuration produce identical report sequences (NFR-1105 AC 1). 2. All generated batches validate against `telemetry.v1.yaml`. 3. Positions stay inside the configured area. 4. No reference to any service project or database (architecture test, NFR-1101).
- Dependencies: S2-04.

**S2-14: `simulator`: control API and run orchestration.** Owner: `simulator`.
Control API (`simulation.manage`, Exercise incidents only): start a run (incident, count, seed, area, intervals), pause and resume one searcher's uplink, stop the run. For each searcher, creates a simulated participation through the `operations` API and sets it to Scanning; uploads through `telemetry`; handles `4xx` and `5xx` per ICD-001 §2.6 (retry with backoff and jitter, keep buffered batches).

- AC: 1. Starting a run on a Real incident is rejected (FR-513 AC 1). 2. 50 searchers run in one incident (FR-513 AC 4). 3. Pausing a searcher stops its uploads only; resuming uploads the buffered reports in order. 4. Stopping the run checks out its participations.
- Dependencies: S2-09, S2-11, S2-13.

**S2-15: `realtime-gateway`: hub, subscription, and fan-out.** Owner: `services/realtime-gateway`.
SignalR `/hubs/c2` per ICD-002 v0.2: `subscribeIncident` (requires `c2.view`; returns current sequence per stream and `serverTime`), `unsubscribeIncident`; consumes telemetry and operations events and maps them to live messages; the coverage stream reports sequence 0 and sends nothing. Stateless (ADR-0005).

- AC: 1. Subscription without `c2.view` is rejected. 2. Every sent message validates against `c2-realtime.v1.yaml`. 3. Two C2 connections receive the same messages (FR-708). 4. On a consumer gap or restart, the gateway sends `stream.resync-required.v1` to subscribed clients.
- Dependencies: S2-04, S2-05, S2-07, S2-12 (event contract only), S2-09 (event contract only).

**S2-16: `realtime-gateway`: 500 ms position batching.** Owner: `services/realtime-gateway`.
Per incident, at most one `participant.positions.v1` message per 500 ms with the latest position per participation, `seq` and `fromSeq` per D2; flush before forwarding any other message of the same stream.

- AC: 1. Unit tests with a fake clock: batching window, latest-position-wins by `deviceTime`, `fromSeq`/`seq` correctness. 2. A comm-status event inside a window is delivered after the flushed batch, never before it. 3. The C2 client algorithm sees no false gaps over a 10-minute simulated run.
- Dependencies: S2-15.

**S2-17: `edge-gateway`: minimal routing.** Owner: `edge-gateway`.
YARP routes for `/v1/c2/...` snapshots (to `telemetry` and `operations`; the coverage snapshot returns `503` with `reasonCode` `stream.unavailable` until Sprint 3, ICD-002 §1.1 rule 4), `/v1/telemetry/...`, `/v1/incidents...`, the simulator control API, and `/hubs/c2` (WebSocket); CORS for the configured C2 origin; built with the service defaults.

- AC: 1. The C2 reaches all its endpoints through one origin. 2. WebSocket upgrade works through the gateway. 3. Requests from a non-configured origin are refused by CORS.
- Dependencies: S2-03.

### 6.3 C2

**S2-18: C2: `MockFeed` time rebasing.** Owner: `apps/c2-web` / `live-feed`.
Per D3: `MockFeed` shifts all fixture times so that the first message time equals the playback start; the fixture-generator `--start-time` workaround is no longer needed.

- AC: 1. A fixture generated days ago shows correct "time since last update". 2. Playback stays deterministic for a given fixture (S1-05 AC 2).
- Dependencies: none.

**S2-19: C2: `HubFeed`.** Owner: `apps/c2-web` / `live-feed`, `app-shell`.
Implements `LiveIncidentFeed` with the SignalR client and the generated snapshot client: ICD-002 §1 client algorithm with `fromSeq`; server clock offset (D3); reconnect and `failed`-stream retry with backoff (D4); stream-health indicator; feed selected by configuration (mock or live); the coverage stream is `unavailable`.

- AC: 1. Contract tests against recorded hub traffic and snapshot examples. 2. Hub reconnection after a gateway restart within 30 s of recovery (NFR-801), followed by resync without duplicates. 3. No module outside `live-feed` (and the health indicator in `app-shell`) changes; architecture checks pass. 4. OQ-010 behavior is unchanged (neutral state until the incident `mode` is known).
- Dependencies: S2-01, S2-15, S2-16, S2-17.

### 6.4 Integration, verification, carry-over

**S2-20: Compose `services` profile and demo script.** Owner: `deploy/compose`, `tools/demo`.
`services` and `full` profiles (ADR-0012 §5) with all Sprint 2 services, one database per service on the shared PostgreSQL instance (ADR-0002 rule 1), health-based startup order; the demo script that opens the Exercise incident (D7) and starts a seeded simulator run; an end-to-end smoke test (simulator → C2 state) runnable in CI.

- AC: 1. `docker compose --profile full up` plus the demo script reaches demo step 3 on a clean machine. 2. The smoke test asserts that N simulated participants appear in the telemetry snapshot and on the hub within 10 s. 3. S0-04 acceptance criteria re-verified and recorded.
- Dependencies: S2-14, S2-17, S2-19.

**S2-21: NFR-101 latency measurement.** Owner: `docs/performance`.
Measure server-receive → C2-display latency with 50 simulated searchers (NFR-101 AC 1), with the 500 ms batching; resolve ICD2-OP-1.

- AC: 1. Method and results recorded in `docs/performance/` (p95 ≤ 2 s required). 2. ICD2-OP-1 closed or a proposal recorded in `open-questions.md`.
- Dependencies: S2-20.

**S2-22: Restart and fault-isolation tests.** Owner: `tests/e2e` (location per S2-02 convention).
Automated scenarios on the Compose environment: restart `telemetry`, `realtime-gateway`, and `operations` mid-run; stop NATS for 60 s.

- AC: 1. No acknowledged report is lost in any scenario (NFR-801 AC 1, NFR-802 AC 1). 2. With NATS stopped, uploads are still acknowledged and the map catches up after recovery (NFR-803 AC 1, adapted: coverage and alerts are not yet built). 3. The C2 recovers automatically within 30 s of each component's recovery.
- Dependencies: S2-20.

**S2-23 (carry-over of S1-13): iPhone and Android feasibility spike.** Owner: `spikes/mobile-feasibility`.
Unchanged scope and AC from S1-13; PR #31 continues.

- Dependencies: none. Non-blocking. Outcome feeds ADR-0010 §6, DD-6, DD-7.

**S2-24 (carry-over of S1-14, extended): Demo runbooks.** Owner: `apps/c2-web`, `deploy/compose`.
Sprint 1 runbook (recorded feed) and Sprint 2 runbook (live feed) in one document; updated READMEs.

- AC: 1. The Sprint 1 demo (sprint-01 §2) and the Sprint 2 demo (section 4) each run end to end from the runbook on a clean machine.
- Dependencies: S2-18 (Sprint 1 part), S2-20, S2-21, S2-22 (Sprint 2 part).

## 7. Execution Lanes (Claude Code and Antigravity)

Two agents work in parallel on separate branches. Assignment rules: Antigravity gets tasks that are self-contained behind a published contract, have a short dependency chain, or benefit from its built-in browser (C2 behavior, screenshots, measurements). Claude Code keeps the contracts, the shared foundation that sets patterns for every later task, and the services whose correctness rests on persist-before-ack, outbox, and sequencing. Every PR, from either agent, is reviewed by the Claude Code `reviewer` subagent against the issue before the Product Owner merges.

| Lane                     | Tasks, in order                                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code              | S2-00 → S2-01 → S2-02 → S2-03 → S2-04 → S2-05 → S2-06 → S2-07 → S2-08 → S2-09 → S2-10 → S2-11 → S2-12 → S2-15 → S2-16 → S2-14 → S2-20 → S2-22 |
| Antigravity              | S2-18 (after S2-00) → S2-13 (after S2-04) → S2-17 (after S2-03) → S2-19 (after S2-16 and S2-17) → S2-21 (after S2-20) → S2-24                 |
| Product Owner / external | S2-23 (mobile spike, PR #31)                                                                                                                  |

Conflict rule: the two lanes never work on tasks that change the same module at the same time. Contract changes (`contracts/`, `docs/icd/`) are made only in the Claude Code lane; an Antigravity task that finds a contract problem records an open question and stops.

## 8. Risks and Notes

- **First use of Antigravity.** S2-18 is deliberately small, so the handoff (rules, issue, PR, review) is tested before Antigravity takes S2-13. Friction is reviewed in the Sprint 2 retro.
- **Sprint size.** 25 tasks, most of them the first .NET code in the repository. If the sprint runs long, S2-21 and S2-22 move to Sprint 3 first; demo steps 5–7 then become partial. The demo goal (steps 1–4) depends on S2-01 to S2-20.
- **Learning tracks** (vision §14, AR-4): NATS JetStream consumers and outbox; SignalR scale-out assumptions; EF Core with PostGIS. S2-05, S2-06, and S2-15 should start with a short spike inside the task, not a separate task.
- **Temporary authentication** (D5) must never reach a non-development deployment; S2-07 AC 3 enforces this.

## 9. Dependency Overview

```mermaid
flowchart LR
  P1[P-1 ICD-004] --> S201[S2-01 Contract specs]
  P2[P-2 ICD-002 v0.2] --> S201
  S202[S2-02 .NET conventions] --> S203[S2-03 Service defaults]
  S202 --> S204[S2-04 .NET codegen]
  S201 --> S204
  S203 --> S205[S2-05 Event bus]
  S205 --> S206[S2-06 Outbox]
  S203 --> S207[S2-07 Authorization]
  S201 --> S208[S2-08 operations: incident]
  S204 --> S208
  S206 --> S208
  S207 --> S208
  S208 --> S209[S2-09 operations: participation]
  S209 --> S210[S2-10 telemetry: read model]
  S204 --> S210
  S206 --> S210
  S210 --> S211[S2-11 telemetry: ingest]
  S211 --> S212[S2-12 telemetry: comm status + stream]
  S204 --> S213[S2-13 simulator core]
  S213 --> S214[S2-14 simulator control]
  S209 --> S214
  S211 --> S214
  S205 --> S215[S2-15 gateway: hub]
  S207 --> S215
  S212 --> S215
  S215 --> S216[S2-16 gateway: batching]
  S203 --> S217[S2-17 edge-gateway]
  S218[S2-18 MockFeed rebase]
  S201 --> S219[S2-19 HubFeed]
  S216 --> S219
  S217 --> S219
  S214 --> S220[S2-20 Compose + demo script]
  S219 --> S220
  S220 --> S221[S2-21 Latency]
  S220 --> S222[S2-22 Restart tests]
  S220 --> S224[S2-24 Runbooks]
  S221 --> S224
  S222 --> S224
  S218 --> S224
  S223[S2-23 Mobile spike]
  S200[S2-00 AGENTS.md] -.-> S218
```
