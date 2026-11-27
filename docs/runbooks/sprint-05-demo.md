# Sprint 5 Demo Runbook (S5-21)

| Field | Value |
| --- | --- |
| Task | S5-21 (#193) |
| Demo script | [sprint-05.md](../backlog/sprint-05.md) §5 |
| Builds on | [sprint-04-demo.md](sprint-04-demo.md), [sprint-03-demo.md](sprint-03-demo.md), and [sprint-02-demo.md](sprint-02-demo.md) (prerequisites, Windows notes, troubleshooting) |
| Audience | Product Owner or any developer starting from a clean checkout |
| Time | ~8 min first Compose build, ~20 min interactive run |

What this demo shows: the full operational incident lifecycle from opening to closure with two concurrent C2 users (**Browser 1** = Incident Commander, **Browser 2** = C2 Operator). The commander opens and switches between isolated Exercise incidents (FR-201, FR-215, FR-216, FR-710); edits details and drags the search-area radius on the 3D map with optimistic concurrency and live propagation within 10 s (FR-203, FR-204, FR-207, FR-709, NFR-104); manages subjects, photos, and vault-isolated sensitive fields so sensitive values never cross into `operations`, SignalR, or the event log (FR-208, FR-209, FR-1006, FR-1007, ADR-0022); adds and moves typed reference points while preserving recorded coverage (FR-205, FR-206, FR-207 AC 3); runs the 50-searcher coverage simulation within the 5 s NFR-105 target; appends manual entries and linked corrections in the append-only event log (FR-901 to FR-906, ADR-0021); and ends the search, checks accountability, overrides close with a mandatory reason, and verifies closed-incident read-only enforcement everywhere (FR-210 to FR-214, FR-1011).

Path: C2 web → Keycloak (OIDC Authorization Code + PKCE, under `/auth`) → `edge-gateway` (single origin, bearer token) → `identity` + `operations` + `subject-vault` + `telemetry` + `coverage` + `realtime-gateway` + `simulator`.

## 1. Prerequisites

Same as [sprint-04-demo.md](sprint-04-demo.md) §1:

- Node.js 22+, Docker Compose v2.30+ (Windows: Docker Desktop with WSL2, `DOCKER_HOST` empty), Chrome/Chromium with hardware acceleration.
- Two isolated browser sessions:
  - **Browser 1** (normal Chrome window): **Incident Commander** (holds `incidents.create`, `incidents.edit`, `incidents.searcharea.edit`, `incidents.refpoints.manage`, `subjects.manage`, `subjects.resolve`, `subjects.sensitive.view`, `subjects.sensitive.edit`, `subjects.sensitive.audit`, `log.view`, `log.write`, `incidents.endsearch`, `accountability.view`, `incidents.close`, `incidents.close.override`).
  - **Browser 2** (Chrome Incognito or Firefox): **C2 Operator** (holds C2 view/edit/log capabilities without `subjects.sensitive.view` or `incidents.close.override`, matching Appendix A).
- One sample JPEG/PNG photo file (< 5 MB, fictional/non-identifying image) ready on disk for demo step 5.
- Free localhost ports: `5000` (`edge-gateway`), `5173` (`c2-web`), `8081` (Keycloak direct dev port), `5432`, `4222`, `8222`, `18888`, `4317`.
- All commands run from the repository root.

Default development credentials (from `deploy/compose/compose.yaml`, development only — never use outside local dev):

| Account / Client | Username / Client ID | Default secret / password |
| --- | --- | --- |
| Seeded System Administrator | `sar-admin` | `Admin-Temp-Pass-1` (forced change at first login) |
| Simulator client (`client_credentials`) | `simulator` | `simulator_dev_secret` (`SIMULATOR_CLIENT_SECRET`) |
| Realtime gateway lookup client | `realtime-gateway` | Configured in `deploy/compose/compose.yaml` |

## 2. Clean-machine start and demo user bootstrap (demo step 1)

Drop any previous volumes so PostgreSQL initializes all databases with separate owner/runtime roles (ADR-0023, S5-03), Keycloak imports `deploy/keycloak/realm-sar.json` fresh, and every service (including `subject-vault`) migrates and starts cleanly:

```bash
docker compose -f deploy/compose/compose.yaml --profile full down -v
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait
npm ci
```

Verify every container in the `full` profile is healthy (including `operations`, `subject-vault`, `identity`, `telemetry`, `coverage`, `realtime-gateway`, `edge-gateway`, `simulator`, `c2-web`):

```bash
docker compose -f deploy/compose/compose.yaml --profile full ps
```

Run the Sprint 5 demo bootstrap script (S5-19) to provision the **Incident Commander**, **C2 Operator**, and a **Trained** field user, and print their login credentials plus ready-to-run `curl` tokens for steps 6, 9, and 11:

```bash
node tools/demo/src/incident-demo.mjs setup
```

> Note: Check `tools/demo/src/` for the exact script entrypoint added in S5-19 if renamed during integration.

Log in at `http://localhost:5173`:

- **Browser 1:** sign in as the **Incident Commander**.
- **Browser 2:** sign in as the **C2 Operator**.

Switch between **Hebrew (RTL)** and **English (LTR)** in the header at any point to verify both directions.

## 3. Interactive two-browser walkthrough (demo steps 2–11)

Keep **Browser 1** (Incident Commander) and **Browser 2** (C2 Operator) visible side by side.

| Step | Browser / Terminal | Action | Expected observation |
| --- | --- | --- | --- |
| **2** | Browser 1 & Browser 2 | Observe the incident list (`/`). In **Browser 1**, click **New incident**, enter a name (e.g. `Carmel Exercise 1`), click a point on the map (or enter coordinates), and click **Open incident**. | The list starts with no open incidents (FR-216). The new incident opens immediately with the **EXERCISE** banner (FR-217), the default circular search area (FR-201, FR-202), and a primary **IPP** marker. **Browser 2**'s incident list updates to show `Carmel Exercise 1`, and the **Event log** panel shows an **Incident opened** entry (FR-901, FR-902). |
| **3** | Browser 1 | Return to the incident list, open a second incident (`Negev Exercise 2`), and switch back and forth between both incidents using the **Switch incident** dropdown in the incident header. | Switching completely resets participants, reference points, subjects, coverage, selection, and event log — zero data leaks between incidents (FR-215, FR-710). Open `Carmel Exercise 1` in both browsers for steps 4–11. |
| **4** | Browser 1 → Browser 2 | In **Browser 1**, open **Incident details** → **Edit details**, set **Type** to **Child** and **Sensitivity** to **Sensitive**, and click **Save**. Next, drag the circular search-area resize handle on the map (or edit **Radius (metres)** by keyboard) and release. | Dragging issues **one** command on release (not per frame). **Browser 2** reflects the updated type, sensitivity, and search-area circle within **10 s** (NFR-104). The **Event log** displays **Incident details changed** and **Search area changed** entries showing old and new values (FR-203, FR-204, FR-207). *(Optional conflict check: edit from both browsers at the same version to confirm `Changed by X at T` and automatic reload, FR-709.)* |
| **5** | Browser 1 | In **Subjects**, click **Add subject**. Observe the yellow **fictional-data notice** (FR-208 AC 4). Add **Subject 1** (fictional name) and save; edit **Subject 1** to upload the sample photo (< 5 MB). Click **Show sensitive details** → **Edit sensitive details**, enter fictional medical background and a family contact, and save. Add **Subject 2** (e.g. `Unknown`). | Both subjects appear in the **Subjects** panel with Subject 1's thumbnail photo and **Unresolved** status (FR-705). In the **Event log**, the vault write appears as **Sensitive subject fields changed** listing **only field names** (`sensitiveBackground, contacts`) and time — never any sensitive value (FR-209 AC 2, FR-1006). Closing/hiding the sensitive section clears it from memory; **Browser 2** does not even see the **Show sensitive details** button. |
| **6** | Terminal | Using the tokens printed in step 1 (with `INCIDENT_ID` and `SUBJECT1_ID`), verify strict vault isolation (FR-1006 AC 1, FR-1007):<br>1. `curl -s -H "Authorization: Bearer $OPERATOR_TOKEN" http://localhost:5000/v1/c2/incidents/$INCIDENT_ID/operations-snapshot \| jq .`<br>2. `curl -i -H "Authorization: Bearer $OPERATOR_TOKEN" http://localhost:5000/v1/subjects/$SUBJECT1_ID/sensitive`<br>3. `curl -s -H "Authorization: Bearer $COMMANDER_TOKEN" http://localhost:5000/v1/subjects/$SUBJECT1_ID/sensitive-access \| jq .` | 1. The operations snapshot contains Subject 1's non-sensitive fields and **zero** sensitive fields.<br>2. The vault request without `subjects.sensitive.view` returns **HTTP 403** (`auth.capability-missing`).<br>3. The sensitive access record (S5-11) lists **Browser 1**'s read with commander actor, `subjectId`, and timestamp. |
| **7** | Browser 1 | In **Reference points**, click **Add point**, select **PLS (Point Last Seen)**, pick a location on the map (or enter coordinates), add a source, and submit. Then drag the primary **IPP** handle on the map (or move it via **Edit** by keyboard) to a new location. | Both **IPP** and **PLS** appear on the map with distinct shapes and localised type labels (FR-205, FR-206 AC 1). Moving the primary IPP moves the circular search area; already-recorded coverage stays intact and coverage % recomputes (FR-206 AC 3, FR-207 AC 3). Both actions append entries to the **Event log**. |
| **8** | Terminal + Browser 1 & 2 | Start simulated searchers inside `Carmel Exercise 1` (using the incident ID):<br>`node tools/demo/src/demo.mjs up --incident-id $INCIDENT_ID --count 20 --seed 1 --sweep-width 20` | Simulated searchers appear on the 3D map and swept-area coverage polygons + coverage % appear within **5 s** of location reports (NFR-105; see [docs/performance/coverage-latency.md](../performance/coverage-latency.md) for the 50-searcher measurement). |
| **9** | Browser 1 & Terminal | In **Event log**, click **Add entry**, enter a manual note with an optional map location, and submit. Click **Correct** on that entry and append a correction. Filter the log by selecting the **Manual entry** / **Correction** type chips and typing the actor name. Finally, run from terminal with the **Trained** field user token:<br>`curl -i -H "Authorization: Bearer $TRAINED_TOKEN" http://localhost:5000/v1/incidents/$INCIDENT_ID/log` | The manual entry and its correction appear live in both browsers **without refresh**, linked (`Corrects #N` / `Corrected by #M`) with **no edit or delete buttons** (FR-903, FR-904, FR-905). Combining type + actor filters narrows the list cleanly. The Trained user's `curl` without `log.view` is rejected with **HTTP 403** (`auth.capability-missing`, FR-906). |
| **10** | Browser 1 & Terminal | In **Subjects**, resolve **Subject 1** with outcome **Found alive**. Confirm the search continues without closing. Resolve **Subject 2** with outcome **Found alive**. Click **End search** from the prompt banner (or from **Incident status**) and confirm. Then try creating a new simulated participation for `$INCIDENT_ID`. | Resolving Subject 1 keeps the incident active; resolving the last subject displays the **"All subjects are resolved. You can now end the search."** prompt without ending automatically (FR-210 AC 3). Confirming **End search** transitions the incident to **Demobilizing** (`subStatus: demobilizing`): a new join is rejected (`409`), while existing simulated searchers' positions continue arriving for safety tracking (FR-211). |
| **11** | Browser 1 & Terminal | Stop the simulator or leave simulated searchers active (not checked out). In **Incident status**, observe the **Accountability — unaccounted participants** list (showing last known position and last update from telemetry, and `—` for absent phone/team). Click **Close incident**, choose outcome **Found alive**, and click **Close incident** (without override). Next, check **Override accountability check**, enter a non-empty reason (e.g. `All simulated units stood down`), and submit.<br>Verify read-only effects:<br>1. Confirm every edit/add/resolve/log-write button is hidden in **Browser 1** and **Browser 2**, and the **Incident status** banner reads **"This incident is closed and read-only."**<br>2. Confirm `PUT /v1/subjects/$SUBJECT1_ID/sensitive` returns **HTTP 409** (closed incident rejected in `subject-vault`).<br>3. Send a buffered telemetry batch with `deviceTime` **after** `closedAt` (rejected) vs **before** `closedAt` (accepted, FR-214 / FR-1011).<br>4. Return to `/` and filter by **Closed**: `Carmel Exercise 1` appears as **Closed**. | First close attempt is rejected with **HTTP 409** (`incident.accountability-not-empty`) and lists the unaccounted participants inside the dialog (FR-213 AC 1). Submitting override without a reason is blocked client-side; submitting with a reason closes the incident and logs **Incident close overridden** + **Incident closed** (FR-213 AC 2–3). Every view and API enforces read-only after close (FR-214 AC 1). |

## 4. Automated verification suites

Run the Sprint 5 smoke test and end-to-end verification suite (S5-19, S5-20) once the `full` stack is running:

```bash
node tools/demo/src/smoke.mjs
npm run e2e:sprint5 -w @sar/e2e
```

To verify all C2 unit/component/architecture/i18n checks locally without Docker:

```bash
npm run format:check
npm run typecheck
npm run lint
npm test -w @sar/i18n
npm test -w @sar/c2-web
npm run build
```

## 5. Clean up

Stop any running simulator process and remove all Compose containers and volumes:

```bash
node tools/demo/src/demo.mjs stop || true
docker compose -f deploy/compose/compose.yaml --profile full down -v
```

## 6. Troubleshooting

See [sprint-04-demo.md](sprint-04-demo.md) §7 and [sprint-03-demo.md](sprint-03-demo.md) §6. Additionally:

| Symptom | Cause and fix |
| --- | --- |
| `PUT /v1/subjects/{id}/sensitive` fails with `404 subject.not-found` right after creating a subject | `subject-vault` projects subjects asynchronously from NATS `sar.operations.*`. The vault waits up to 2 s (D4) and the C2 automatically retries once; if it persists, check `docker compose logs subject-vault nats`. |
| Photo upload fails with `413 request.too-large` | Photo exceeds the 5 MB application / 6 MB `edge-gateway` limit (S5-13 AC 3). Use a JPEG, PNG, or WebP image under 5 MB. |
| **Show sensitive details** button is missing | The signed-in user lacks `subjects.sensitive.view` for the incident's mode (`exercise` vs `real`). Verify capabilities via `GET /v1/me`. |
| **Override accountability check** checkbox is missing in the Close dialog | Only users holding `incidents.close.override` (such as Incident Commander) can override accountability blocks (FR-213 AC 2, Appendix A). |
| Event log entries do not appear for a user | Confirm the user holds `log.view` (`realtime-gateway` only forwards `log.entry-added.v1` to connections holding `log.view`, S5-12 AC 2). |
| Database startup permission error | Run `docker compose -f deploy/compose/compose.yaml --profile full down -v` so `db-init` recreates the owner and runtime PostgreSQL roles cleanly (ADR-0023). |

## 7. Verification Record

- **C2 implementation & automated tests (S5-14 through S5-18):** All C2 unit, component, architecture (`depcruise`), unused-export (`knip`), contrast, and bilingual (`en`/`he`) i18n checks pass locally across PRs #197–#201 (64 test files, 553 tests).
- **Pending live clean-machine two-browser execution (S5-21 AC 1):** Written against the Sprint 5 contracts, ADRs (0021–0023), ICDs (002 v0.6, 004 v0.4, 005 v0.2, 006 v0.1), and C2 UI (S5-14–S5-18). Full live end-to-end execution on a clean machine with both browsers awaits merging the remaining backend/integration PRs (`S5-06`–`S5-12`, `S5-19`, `S5-20`) alongside the C2 PRs (`#197`–`#201`), after which the exact S5-19 demo script command name/flags should be confirmed in one dry-run.
