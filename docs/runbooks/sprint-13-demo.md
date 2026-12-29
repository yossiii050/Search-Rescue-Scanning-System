# Sprint 13 Demo: Command's Safety Controls

Needs the Compose stack with the `services` profile ([sprint-05-demo.md](sprint-05-demo.md) §1) and a user with the Incident Commander role.

The automated form of this demo, without the screens, is `npm run e2e:sprint13 -w @sar/e2e` (nightly, `e2e-incidents`).

| # | Do | See |
|---|---|---|
| 1 | In the C2, open an exercise incident and set the search area. On a phone, join it and start scanning. | The searcher moves on the map and coverage grows. **Overview** shows the commander summary: one participant scanning. |
| 2 | From a second phone, join, then remove that participant in the C2. | The second phone deletes the incident data. |
| 3 | In **Overview**, choose **Disconnect field devices**. Read the confirmation, then **Disconnect now**. | A red **DISCONNECTED** bar for every C2 user. The first phone says it was disconnected and deletes the incident data. |
| 4 | Walk with the first phone still open. | The position keeps updating in the C2; coverage does not grow. |
| 5 | Try to join from a third phone. | The incident does not accept joins. |
| 6 | Check out on the first phone. | Its position stops updating. |

A disconnect cannot be undone: use an exercise incident. It reaches a phone only while the field app is open (ADR-0026).
