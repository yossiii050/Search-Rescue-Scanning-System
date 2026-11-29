# Sprint 6 Demo Runbook (S6-28)

| Field       | Value                                                                                                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task        | S6-28 (#233)                                                                                                                                                                                    |
| Demo script | [sprint-06.md](../backlog/sprint-06.md) §5                                                                                                                                                      |
| Builds on   | [sprint-05-demo.md](sprint-05-demo.md) (prerequisites, clean-machine start, Windows notes), [sprint-04-demo.md](sprint-04-demo.md) and [sprint-02-demo.md](sprint-02-demo.md) (troubleshooting) |
| Audience    | Product Owner or any developer starting from a clean checkout                                                                                                                                   |
| Time        | ~8 min first Compose build, ~25 min interactive run                                                                                                                                             |

What this demo shows: participation management, teams, and tasking in an Exercise incident. 8 simulated searchers join (2 TL-qualified, one with `medical`; 3 trained; 3 casual). The commander approves and rejects Casual searchers (FR-305), builds teams Alpha and Bravo with leaders, invitations, and moves (FR-309, FR-310, FR-313), draws an area task on the map with the beyond-search-area warning (FR-401), assigns it to a team (FR-403), watches Accepted → In progress with a live coverage % (FR-407, FR-608), sees a rejected assignment return to the queue (FR-404, FR-409), reads a partial outcome with reason and coverage % and closes the task (FR-408, FR-412), removes and releases searchers with accountability (FR-318, FR-319, FR-212), sees "assignee left" (FR-411), handles a team without a leader (FR-314), and ends the search so every remaining task is suspended (FR-211 AC 1, FR-412). The event log shows every step (FR-902).

Path: C2 web → Keycloak (OIDC Authorization Code + PKCE, under `/auth`) → `edge-gateway` (single origin, bearer token) → `identity` + `operations` + `telemetry` + `coverage` + `realtime-gateway` + `simulator`.

## 1. Prerequisites

Same as [sprint-05-demo.md](sprint-05-demo.md) §1, with one browser (**Browser 1**, Incident Commander) and a terminal. The simulated field (`tools/demo/scenarios/sprint-06.json`) answers invitations and assignments after 1 s, reports a partial outcome after 40 s, and checks out searcher 5 while it works on a task.

## 2. Clean-machine start (demo step 1)

```bash
docker compose -f deploy/compose/compose.yaml --profile full down -v
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait
docker compose -f deploy/compose/compose.yaml --profile full ps
npm ci
```

Create the Incident Commander and open an Exercise incident with the 8 simulated searchers (demo steps 1 and 2). The API-level script does all of the demo steps without a browser; for the interactive demo, use its set-up only, see §4:

```bash
node tools/demo/src/incident-demo.mjs setup        # prints the commander's credentials and tokens (Sprint 5, S5-19)
```

Log in at `http://localhost:5173` as the commander and open an Exercise incident (Sprint 5 flow; note its id from the URL). Then start the Sprint 6 scenario (8 simulated searchers) against it with the simulator API, using the scenario file `tools/demo/scenarios/sprint-06.json` and the incident id (`startRun` of `tools/demo/src/client.mjs`, `POST /v1/simulator/runs`). The API-level script `node tools/demo/src/sprint6-demo.mjs` does the same set-up and then all steps without a browser.

## 3. Interactive walkthrough (demo steps 3–11)

| Step   | Action in the C2                                                                                                                                                                                                                                                                               | Expected observation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **3**  | In **Participants**, three `casual-…` searchers show **Pending approval**. Select two, click **Approve**. Select the third, click **Reject**, enter a reason, click **Confirm rejection**. Set **Filter by qualification** to `medical`.                                                       | The two approved searchers show **Awaiting team** (FR-305 AC 1–3), the third shows **Rejected**. The filter lists only `tl-medical-…` (FR-308). The log shows **Participant approved** and **Participant rejected** (FR-902).                                                                                                                                                                                                                                                                               |
| **4**  | In **Teams**, click **New team**, create **Alpha** and **Bravo**. On each, **Appoint leader** (Alpha: `tl-medical-…`, Bravo: `tl-…`). On Alpha, **Invite** both approved Casual searchers, **Send invitation**. On Bravo, **Move participant in** `trained-003`.                               | The simulator accepts the invitations within seconds; the two searchers become **Joined** members of Alpha (FR-310). `trained-003` moves into Bravo (FR-313). Leader badges show (FR-309).                                                                                                                                                                                                                                                                                                                  |
| **5**  | In **Tasks**, click **New area task**, name it `North ridge`, click **Draw area on map**, click four or more points reaching beyond the search circle, **Close polygon**, **Confirm area**, set sweep width `30`, **Create task**.                                                             | A warning says the task extends beyond the search area (FR-401 AC 3). The task appears in the **Task queue** with reason **Unassigned** and its time in queue (FR-409 AC 1, FR-401 AC 4).                                                                                                                                                                                                                                                                                                                   |
| **6**  | On the `North ridge` card, choose **Alpha** in **Assign to**, click **Assign**.                                                                                                                                                                                                                | The assignment shows **Offered**, then **Accepted**; the task goes **Assigned → Accepted → In progress** (FR-403 AC 4, FR-407 AC 1) and leaves the queue (FR-409 AC 2). The card shows a coverage % with the word "estimate" and the map shows the task area live (FR-608, FR-610).                                                                                                                                                                                                                         |
| **7**  | Start a second run with one independent Trained searcher that rejects every assignment (see §4 or `sprint6-lib.mjs` step 7). Create the task `South slope` by API or on the map. Open **Assign to** on its card: no Casual searcher is offered (FR-403 AC 1). Assign the independent searcher. | The assignment ends as **Rejected** with the reason; the task is back in the **Task queue** with reason **Rejected by assignee** (FR-404 AC 2, FR-409). A server rejection of a Casual assignee, if forced by API, shows the mapped message "Casual participants cannot be assigned a task directly".                                                                                                                                                                                                       |
| **8**  | Wait for Alpha's outcome (≈ 40 s after it starts working).                                                                                                                                                                                                                                     | `North ridge` shows **Reported**; the assignment shows **Outcome: Partially completed**, the reason, and **Coverage at report** (FR-408 AC 1–2); the queue shows **Partial outcome**. Click **Close task**: the task is **Closed**, accepts no new assignments, and its coverage stays visible (FR-412 AC 1, AC 3).                                                                                                                                                                                         |
| **9**  | Select `trained-004`, **Remove**, enter a reason, **Confirm removal**. In **Incident status** → **Accountability**, it is listed; **Mark accounted for** with a note. Select a joined Casual searcher, **Release**. Create the task `East field` and assign `trained-005`.                     | The removed searcher stays on the accountability list until marked (FR-319, FR-212 AC 2). The released searcher is **Checked out** (FR-318). The scenario checks out `trained-005` while it works: `East field` returns to the queue with reason **Partial: assignee left** and its coverage % (FR-411 AC 1).                                                                                                                                                                                               |
| **10** | Select `tl-medical-…` (Alpha's leader), **Release**. On the Alpha card, observe **Leader missing**; click **Supervised by C2**.                                                                                                                                                                | Alpha shows "No leader" and the missing-leader badge, then supervision **C2** (FR-314).                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **11** | In **Incident status**, click **End search**, **Confirm end search**. Read the **Event log**.                                                                                                                                                                                                  | Every remaining task is **Suspended** (or Closed when it was reported), each accepts no new assignments, coverage stays visible (FR-211 AC 1, FR-412). The log lists every step: approved, rejected, team created, leader appointed, invitation sent and answered, task created, assigned, answered, outcome reported, closed, removed, accounted for, released, assignee left, leader missing, task suspended, search ended (FR-902; all types are formatted and translated in English and Hebrew, S6-27). |

Switch the language to Hebrew once (language switch in the header): all panels above, the queue reasons, the assignment states, and the log entries show Hebrew text and a right-to-left layout.

## 4. Automated verification suites

API level (S6-11, no browser; needs the `full` stack and Keycloak):

```bash
node tools/demo/src/sprint6-demo.mjs        # demo steps 2–11 with assertions per step
npm run e2e:sprint6 -w @sar/e2e             # the same flow plus the event log types
```

Browser level (S6-28, Playwright against the C2; `E2E_CHROMIUM_PATH` selects a Chromium, `E2E_HEADED=1` shows it):

```bash
npm run e2e:sprint6-c2 -w @sar/e2e          # tests/e2e/src/sprint6-c2.spec.mjs: demo steps 3–11 through the UI
```

Without Docker (what the Definition of Done checks locally):

```bash
npm ci && npm run format:check && npm run lint && npm test && npm run build
```

## 5. Clean up

```bash
node tools/demo/src/demo.mjs stop || true
docker compose -f deploy/compose/compose.yaml --profile full down -v
```

## 6. Troubleshooting

See [sprint-05-demo.md](sprint-05-demo.md) §6 and [sprint-04-demo.md](sprint-04-demo.md) §7. Additionally:

| Symptom                                                               | Cause and fix                                                                                                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| The participants stay **Awaiting team** after the invitation          | The simulator answers after about 1 s; check `docker compose logs simulator` and that the run was started with `tools/demo/scenarios/sprint-06.json`. |
| **Assign** does nothing and a "changed by someone else" message shows | Stale task version (FR-709): the C2 reloads the incident; select the assignee and assign again.                                                       |
| No coverage % on the task card                                        | Members must scan inside the task area; wait for the first coverage update (≤ 5 s after reports) and check `docker compose logs coverage`.            |
| Polygon cannot be confirmed                                           | Fewer than 3 vertices or self-intersecting edges; the toolbar shows the reason.                                                                       |
| A task cannot be closed                                               | Only a **Reported** task can be closed (`task.not-reported`); use **Suspend task** otherwise.                                                         |

## 7. Verification Record

Recorded at the end of the Sprint 6 overnight run (2026-11-29, branch `integration/sprint-06`, session without a working container runtime for the stack).

| Check                                                                                                                 | Result                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C2 unit, component, architecture, i18n, contrast, build (`npm run lint`, `npm test`, `npm run build`, S6-20 to S6-28) | Passed locally, see the S6-28 PR for the command output.                                                                                                                                                                                 |
| Backend tasks S6-04, S6-05, S6-06, S6-09, S6-11                                                                       | Merged into `integration/sprint-06`.                                                                                                                                                                                                     |
| Docker daemon and the `full` Compose stack                                                                            | **Not available in the run.** The Docker CLI was installed but no daemon ran; starting one by hand allowed some image pulls but Docker Hub answered `429 Too Many Requests`, and building the .NET service images was not attempted.     |
| `tests/e2e/src/sprint6-c2.spec.mjs` (browser, steps 3–11)                                                             | **Not run.** Written against the C2 labels of S6-20 to S6-27; it loads, and it fails at its first call because no stack answers (expected). Selectors were not verified against a live C2 and may need adjustment on the first real run. |
| `tests/e2e/src/sprint6.test.mjs` and `tools/demo/src/sprint6-demo.mjs` (API level, S6-11)                             | **Not run** by this task (same reason).                                                                                                                                                                                                  |
| Interactive walkthrough of §3                                                                                         | **Not performed.** The step table is derived from the S6-20 to S6-27 component tests and the demo script; it awaits one live dry run.                                                                                                    |

Next step for the Product Owner: run §2, §3, and `npm run e2e:sprint6-c2 -w @sar/e2e` once on a machine with Docker, then replace the three "Not run" rows with the observed results.
