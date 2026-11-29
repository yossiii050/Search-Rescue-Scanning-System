# Permission propagation (NFR-104, S4-17)

NFR-104: a change of a user's roles, qualifications, or block status applies to the user's next action within 10 seconds (p95). This report measures it end to end for the three changes the Product Owner can make from the administration view.

## Method

`tests/e2e/src/security.test.mjs`, part (b), run through the edge gateway origin against the real stack: Keycloak (realm `sar`), `identity`, `operations`, `realtime-gateway`, NATS JetStream, PostgreSQL. Per repetition, for a registered user whose session is already open:

| Change     | Setup                                                                  | Time stops when                                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assignment | a Casual user with a token and an open hub connection                  | REST: `GET .../operations-snapshot` with the old token stops answering `403`; hub: `subscribeIncident` on the same connection succeeds                                                 |
| Block      | the same session after the assignment                                  | REST: the same call answers `403 auth.user-blocked`; hub: the connection is closed with the close error `session.revoked`                                                              |
| Revocation | a fresh session of a C2 Operator (after the unblock) with a hub client | REST: the call answers `403` again; hub: the connection is closed with `session.revoked` (a user who loses `c2.view` is thrown out of the hub, ICD-002 section 2.2)                    |

The clock starts just before the administrative HTTP call and the effect is polled every 50 ms, so every value includes the call itself and up to 50 ms of polling. 50 repetitions per change and channel; each wait gives up after 15 s (which would fail the run). The pass criterion is p95 <= 10 s for every change and channel. The chain being measured is the outbox publish of `identity` (initial budget 1 s), the consumer of each service or of the gateway (1 s), and for REST the read model lookup on the next request (ICD-005 section 3 rule 6).

## Results (2026-11-26, 50 repetitions)

| Change     | Channel | p50 ms | p95 ms | max ms |
| ---------- | ------- | -----: | -----: | -----: |
| Assignment | REST    |    131 |    284 |    288 |
| Assignment | Hub     |    122 |    274 |    282 |
| Block      | REST    |    258 |    267 |    316 |
| Block      | Hub     |    237 |    287 |    287 |
| Revocation | REST    |    237 |    248 |    251 |
| Revocation | Hub     |    213 |    219 |    263 |

Every p95 is far under the 10 s budget (NFR-104 met with a margin of more than 30 times). Raw numbers: [permission-propagation.json](permission-propagation.json).

## Conditions and limits

- **Environment:** one Linux host, the infrastructure (PostgreSQL, NATS, Keycloak) in Docker containers from `deploy/compose/compose.yaml` and the seven .NET services started with `dotnet run` and the same configuration (the Docker images could not be built in this environment: NuGet is not reachable from a build container). The nightly workflow `e2e-security.yml` will measure the same on the compose stack built from source; until it has run, this report is the only evidence and was not taken on built images. The raw file records the commit and the environment of the run.
- **Idle system:** no other load. The outbox relay polls every second at most, so the published numbers are dominated by that interval and the 50 ms polling; a loaded bus adds queueing.
- **Hub numbers measure the read model path:** the hub assignment time is the time until `subscribeIncident`, which re-reads the identity read model of the gateway per call (`PrincipalRefresh`), succeeds; nothing is pushed to the connection on an assignment. Block and revocation close the connection (`session.revoked`).
- **Found by this measurement and fixed (commit `task/141`, `RefreshCapabilitiesHubFilter`):** an open hub connection kept the claims of the moment it connected, so a role assigned afterwards did not apply to `subscribeIncident` until a reconnect (FR-108 AC 1). The gateway now re-reads the identity read model before every hub method (`PrincipalRefresh`). The first run, before the fix, timed out on the hub for the assignment. A later run showed one 15 s outlier on the hub assignment: a Casual user's connection was closed by an unrelated identity event; the gateway now closes only a blocked user or one who held `c2.view` and lost it (`task/141`, second fix). This report is the run after both fixes.
- Qualification changes (trust level) travel the same path as role changes (the same state-carrying event), so they are not measured separately.
