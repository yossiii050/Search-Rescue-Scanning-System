# Sprint 15 Demo: The Searcher's Map

Needs the Compose stack with the `services` profile ([sprint-05-demo.md](sprint-05-demo.md) §1) and a user with the Incident Commander role.

The automated form of this demo, without the screens, is `npm run e2e:sprint15 -w @sar/e2e` (nightly, `e2e-incidents`).

| # | Do | See |
|---|---|---|
| 1 | In the C2, open an exercise incident and set the search area. On a phone, join it. | The search area on the phone's map; no coverage yet. |
| 2 | Start scanning and walk. | The track follows. Within about half a minute, the covered ground is filled under the track, and the sheet shows **My coverage (estimate)**. |
| 3 | Turn on flight mode and keep walking. | The track keeps growing. The last coverage stays and does not grow. |
| 4 | Turn flight mode off. | The stored points are sent; the coverage catches up. |
| 5 | Join with a second phone. | It shows none of the first searcher's coverage. |
| 6 | Check out on the first phone, or disconnect the field devices in the C2. | The coverage is gone from the phone. |

The phone reads the coverage at most every 15 s, so what it shows lags behind the C2 by up to that long. The field app's desk mode (the loopback fixture) draws made-up squares in place of the server's coverage.
