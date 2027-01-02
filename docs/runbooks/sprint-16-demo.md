# Sprint 16 Demo: Reaching the People

Needs the Compose stack with the `services` profile ([sprint-05-demo.md](sprint-05-demo.md) §1), a user with the Incident Commander role, a user administrator, and two searchers who registered with a phone number.

The automated form of steps 1, 4 to 8, without the screens, is `npm run e2e:sprint16 -w @sar/e2e` (nightly, `e2e-incidents`). The offline test of step 9 is `apps/field-web/src/core/offline-buffer.test.ts`.

| # | Do | See |
|---|---|---|
| 1 | Open an exercise incident; both searchers join. In the C2, open the accountability list. | Each entry shows its phone number. |
| 2 | Make a team, appoint searcher A as Team Leader, add searcher B. Look at both phones. | A's team screen shows B's number to tap; B sees only the leader's name and number. |
| 3 | Check out searcher B, or remove them. | The numbers leave B's phone with the rest of the incident data. |
| 4 | On searcher A's phone, send an SOS with a text. | One SOS in the C2 with the text. |
| 5 | On the same SOS, type more details and add them. | The same alert shows the added text; there is no second alert. |
| 6 | The user administrator blocks searcher B while B is in the field. | Within a few seconds B's participation ends and the accountability list shows B as **Blocked: not checked out**; B's phone stops collecting, shows the blocked screen, and has no map data. |
| 7 | In the C2, mark B accounted for, with a note. | B leaves the list. |
| 8 | The administrator unblocks B. | B can sign in again and sees that the participation has ended; to search, B joins again. |
| 9 | With A scanning, turn on flight mode for 30 minutes, close and reopen the app in the middle, then turn flight mode off. | The chip counts the points saved on the phone; after reconnecting it returns to **Sent** and the track in the C2 is complete. |

Not shown by this demo: the numbers of step 2 and step 9 on real phones outdoors (the Product Owner's device runs), and a blocked phone whose session had already expired while offline (open on [#453](https://github.com/yossiii050/search-rescue-scanning-system/issues/453)).
