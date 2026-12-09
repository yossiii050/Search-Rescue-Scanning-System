# Searcher web prototype: findings (2026-12-07)

A throwaway page ([`spikes/searcher-web-prototype/`](../../spikes/searcher-web-prototype/README.md)) checked what a browser-based searcher app can do on a real phone. It is a spike: it informs decisions, it does not change one. It does not modify ADR-0010, any ICD, or the SRS.

## Interim summary (2026-12-07)

Evidence: two runs on one iPhone (iOS 18.7, installed PWA): a capability check of about 2 minutes and one foreground walk of 65 seconds. Enough for direction, not for fixing values.

**1. Can a web app be the searcher app?** In the foreground yes, in the background no.

- Works: GPS in the foreground (1 fix per second, accuracy 3 to 6.5 m after warm-up), compass and motion sensors, wake lock (must be reacquired after the page was hidden), sound, local storage, PWA install.
- Does not work: GPS while the screen is locked or another app is open (0 fixes in 34 s), vibration (not supported on iOS web).
- Not confirmed: delivery of a test notification, battery use (no Battery API in Safari).
- This agrees with ADR-0010 (React Native with Expo): background location and the 4 h continuity of NFR-502 need a native-capable app. A foreground-only web searcher would only be a fallback, and whether it is wanted is a Product Owner decision ([OQ-062](../open-questions.md)).

**2. What the GPS does (input for the coverage mechanism, ADR-0018).**

- Warm-up fixes add coverage of ground that was not walked: the first 8 fixes (7 s) had accuracy 16 to 21 m and positions up to about 28 m off; they count as `low-accuracy` and added about 580 m² in a replay. This is the main finding ([OQ-063](../open-questions.md)).
- Noise during a walk was not a problem: after warm-up the signal is smooth and no segment exceeded the 10 km/h threshold. The earlier worry about noise-induced over-speed segments was not confirmed on this device.
- Reported accuracy is a filtered estimate, not an independent measurement per fix.
- Fixes reach the page in bursts (gaps up to 7.6 s, fix age up to 6.7 s). Coverage is safe because it uses device time (FR-607), but a live display can lag by seconds.
- Example area for the 65 s walk (width 20 m): nominal 1 788 m², certain 545 m², possible 4 692 m².

**3. Still unknown.** Reported accuracy against real scatter (no standing-still run), the loss from thinning the sampling (the walk was short and turning), long background locks, Low Power Mode, Android, Web Push, battery.

**4. Next runs.** One minute standing still in the open; a 5 minute pattern walk; a cold start after airplane mode; a 5 minute screen lock; the notification test button; later Android.

**5. C2 phone fixes** (horizontal overflow clipped, visible height for the body, 16 px touch fields) are in place but not verified on a real iPhone; the cut-off screen could not be reproduced.

The prototype shows its version (`0.5.0` or later should be used, which includes warm-up detection and delivery metrics) and puts it in the JSON report.

## Setup

| Item | Value |
|---|---|
| Date | 2026-12-07 |
| Device | iPhone (Product Owner's), iOS 18.7, Safari engine 26.5.2 |
| Mode | Installed to the home screen (PWA, `display-mode: standalone`) |
| Served over | HTTPS, Tailscale Serve (port 8444), page from a local static server |
| Session length | about 1.1 minutes, one run |
| Screen window / display | 430×873 CSS px (screen 430×932), DPR 3, portrait, language he-IL |

## Results

| Capability | Result | Evidence |
|---|---|---|
| GPS (`watchPosition`, high accuracy) | Works | 12 fixes, accuracy 9 to 19 m (last 11 m), a fix about every 6 s while the page is visible. Permission prompt accepted. |
| Compass and motion sensors | Works | Permission requested explicitly (iOS); compass heading present; 507 `devicemotion` events. |
| Screen wake lock | Works, with a caveat | Acquired. The system released it when the page was hidden. The page reacquired it on return. |
| GPS while the page is hidden | **Does not work** | Screen locked or app switched for 34 s: 0 fixes while hidden; a 36.1 s gap in the track; fixes resumed on return. |
| Notification permission | Granted | Standalone PWA. Delivery of a test notification was **not confirmed** (no click on the test button is in the log). |
| Sound (Web Audio) | Works | Played after a user gesture. |
| Vibration | **Not supported** | `navigator.vibrate` is absent on iOS. |
| Network | Works | Online, round trip to the server 71 ms. Connection type is not exposed by Safari. |
| Battery API | Not available | Safari does not expose it. Battery use must be measured by hand. |
| Local storage (localStorage, IndexedDB) | Works | Values survived a reload. Persistent storage granted (`persist()` = true). |
| PWA (manifest, service worker) | Works | Service worker active, opened as a standalone app. |

## Findings

1. **A web page cannot track a searcher in the background on iPhone.** As soon as the screen locks or the user leaves the page, location stops. A searcher pocketing the phone would leave holes in the swept area (FR-6xx coverage would be understated, never overstated, but incomplete). This is consistent with ADR-0010: reliable background location and the 4 h background continuity of NFR-502 need a native-capable app (React Native with Expo), not a web page.
2. **Foreground tracking is good enough for a fallback.** With the screen kept on by a wake lock, accuracy of about 10 m and a fix every few seconds are comparable to what the coverage service needs. The wake lock must be reacquired every time the page becomes visible again.
3. **Alert channel limits (relevant to ADR-0025, FR-5xx priority events):** there is no vibration on iOS web, sound works only after a user gesture, and a notification shown while the app is closed needs Web Push from a server, which this spike did not test.
4. **Battery cannot be measured from the page** on iPhone. NFR-501 must be measured on the device by hand or in the native app.
5. **Install is required for notifications on iPhone** (Add to Home Screen), and the PWA storage is persistent, which supports an offline buffer for a fallback client.
6. Separately, the Product Owner's review of the C2 on the phone (2026-12-07) showed the screen sometimes shifting or being cut off. Probable causes were fixed in `apps/c2-web/src/shared/styles/global.css` (horizontal overflow clipped, `dvb` height for the body, 16 px touch form fields to stop the iOS focus zoom). This is not yet verified on a real iPhone.

## Coverage lab, run 1 (2026-12-07, iPhone, foreground walk)

One walk of 65 s (68 distinct fixes, about 80 m of real path, no standing-still session). The page was open in the foreground with the wake lock on.

| Item | Result |
|---|---|
| Fix rate | 1 fix per second by device timestamp (median 1.0 s, 62.8 per minute) |
| Warm-up | The first 8 fixes (7 s) had accuracy 16 to 21 m and positions up to about 28 m off; accuracy reached 10 m at fix 9 and 3 to 6.5 m afterwards |
| Accuracy after warm-up | 3.0 to 6.5 m. Many consecutive values are identical (for example 4.7 m for 15 fixes), so the reported accuracy is a filtered estimate, not an independent per-fix measurement |
| Reported speed / heading / altitude | 91% / 76% / 100% of fixes; heading is null when nearly still; reported speed is smooth (about 1.0 to 1.3 m/s while walking) |
| Delivery to the page | Bursty: callbacks arrived in groups (up to 7 fixes within 10 ms), the longest silence between callbacks was 7.6 s, and the oldest fix was 6.7 s old on arrival. The device timestamps stayed regular, so nothing was lost; it is a delivery delay (cause not isolated; scrolling or rendering on the page are possible) |
| Same timestamp, different coordinates | Present at warm-up (cached fixes). The first version of the analysis computed absurd speeds from them (up to 1 987 m/s); fixed by keeping the best-accuracy fix per timestamp |
| Over-speed segments (10 km/h) | 6 of 67 (9%), all in the warm-up. None during steady walking |
| Nominal swept area (width 20 m) | 1 788 m²; the warm-up fixes alone added a large part of it (about 580 m² in a replay of the first 30 fixes), which is coverage of ground that was not walked |
| Uncertainty range | Certain (width minus accuracy) 545 m²; possible (width plus accuracy) 4 692 m² |
| Thinning simulation | 5 s sampling kept 79% of the area, 10 s 72%, 30 s 65%; not conclusive: a short, turning path and the warm-up dominate (15 s kept 87%, above 10 s) |

### What this says about the coverage mechanism (inputs for a decision, not decisions)

1. **Warm-up fixes should not add coverage.** At the start (and probably after a lost signal) fixes come with accuracy of 16 to 21 m and are displaced by tens of meters. ADR-0018 counts them as `low-accuracy` (below the 50 m rejection threshold). Options to evaluate: a stricter rejection threshold, ignoring the first fixes until accuracy settles, or a "settling" state per participation. This touches FR-603 and FR-605, so it is an open question for the Product Owner, not a change.
2. **The earlier worry about noise-induced over-speed segments was not confirmed** on a real iPhone walk: after warm-up the signal is smooth and no segment exceeded 10 km/h. The synthetic test that raised it used much noisier data than this device produced in the open. It may still matter for other phones, tree cover, or urban canyons.
3. **The sampling interval is a free parameter on the phone side (1 Hz source).** The loss from thinning could not be measured well on this walk; a longer pattern walk is needed.
4. **Delivery can be bursty and up to several seconds late.** Coverage correctness is unaffected because ADR-0018 uses device time (FR-607), but live display latency (NFR-101, NFR-105) in a web client has to allow for it.
5. **Reported accuracy is a filtered value.** Its comparison with real scatter needs the standing-still session.

## Run 2 (interim, 2026-12-07)

Recorded by S8-08 (sprint-08 §7.2, D7). Source: the Product Owner's results so far, as given in the "Interim summary (2026-12-07)" at the top of this document. No new device session was run for this record: every value below is restated from that summary (and from run 1 above), nothing is newly measured. Items the Product Owner has not run yet are marked **pending**; they are added here when they arrive.

### Results

| Item | Result | Status |
|---|---|---|
| Foreground GPS (installed PWA, iOS 18.7) | 1 fix per second; accuracy 3 to 6.5 m after warm-up | Measured (one 65 s walk) |
| Warm-up after the start of collection | The first 8 fixes (7 s) at 16 to 21 m, positions up to about 28 m off; about 580 m² of `low-accuracy` coverage of ground not walked, in a replay | Measured (one start, not a cold start) |
| Noise while walking | No segment above 10 km/h after warm-up | Measured (one walk, in the open) |
| Delivery to the page | Bursty: gaps up to 7.6 s, fix age up to 6.7 s; device timestamps regular, nothing lost | Measured (one walk) |
| GPS while the page is hidden (screen locked or another app) | 0 fixes in 34 s; fixes resume on return | Measured (one 34 s interval) |
| Wake lock | Works; released by the system when the page is hidden, must be reacquired on return | Measured |
| Sound (Web Audio) | Works after a user gesture | Measured |
| Vibration | Not supported on iOS web | Measured |
| Compass and motion sensors | Work after an explicit permission request | Measured |
| Local storage and PWA install | Work; `persist()` granted; standalone display | Measured |
| Battery | No Battery API in Safari; drain not measured | **Pending** (to be measured by hand) |
| 5-minute screen lock (follow-up 1) | Not run | **Pending** |
| Low Power Mode (follow-up 1) | Not run | **Pending** |
| Web Push (follow-up 2) | Not built | **Pending** |
| Test notification from the service worker (follow-up 3) | Permission granted; delivery not observed | **Pending** |
| Android, Chrome (follow-up 4) | Not run | **Pending** |
| C2 phone fixes on the real iPhone (follow-up 5) | In place, not verified | **Pending** |
| One minute standing still (follow-up 6) | Not run; reported accuracy against real scatter (CEP95) unknown | **Pending** |
| 5-minute pattern walk (follow-up 6) | Not run; loss from thinning the sampling unknown | **Pending** |
| Cold start after airplane mode (follow-up 6) | Not run | **Pending** |
| Walk among buildings (follow-up 6) | Not run | **Pending** |

### Effects on the readiness items and on OQ-063

The readiness items of `docs/design/field-web-direction.md` §5 and the "GPS settling" rule of ADR-0026 rule 7 are unchanged by this record. Where the results suggest a change, it is recorded as an open question with an interim choice (AGENTS.md rule 2); no decision is edited here.

| Readiness item or decision | What the results say | Open question |
|---|---|---|
| GPS accuracy (Warning) | Every start gives about 7 s of fixes at 16 to 21 m before reaching 3 to 6.5 m. As a warning, Start scan is allowed during that time, and the warm-up fixes become `low-accuracy` coverage (OQ-063). | [OQ-130](../open-questions.md) |
| Keep the app open (Blocking, acknowledge) and the hidden-time notice (ADR-0026 rule 7) | Confirmed: nothing is collected while the page is hidden. Only one 34 s interval was measured; a short pull-down of the control or notification centre may also hide the page. | [OQ-131](../open-questions.md) |
| Location permission, Position fix, Installed to home screen, Sound for alerts, Battery | Confirmed as written: the permission prompt works, a fix arrives, install is needed for notifications, sound needs a gesture, iOS has no Battery API ("Not available on this phone"). | None |
| Items for which no evidence exists yet (Low Power Mode, long lock, notification delivery) | Pending | [OQ-132](../open-questions.md) |
| OQ-063 (deferred to Sprint 9 planning) | Still deferred: the second coverage-lab run (standing still, pattern walk, cold start) is pending. The web client produces the warm-up fixes and has no contract field to mark them. | [OQ-133](../open-questions.md) |
| Live display (NFR-101, NFR-105) | Bursty delivery (up to 7.6 s) can delay the phone's own marker and the upload; coverage is unaffected (device time, FR-607). No readiness item; noted for the Sprint 8 field screen and the M2 latency measurement. | None |

## Limits of this evidence

- One run, one device, one 34 s background interval. Longer locks (5 minutes or more) and the Low Power Mode were not tested.
- Delivery of a notification (service worker) was not observed. Web Push was not tested at all.
- Android, Chrome, and non-installed Safari were not tested.
- Battery drain was not measured.

## Follow-ups

| # | Item | Why | Status |
|---|---|---|---|
| 1 | Repeat the background test with a 5 minute lock on the installed PWA, and once with Low Power Mode on | Confirms or refines finding 1 | Proposed |
| 2 | Add a Web Push test (VAPID, small server) to the prototype | Finding 3: the only way for a web client to alert with the app closed | Proposed |
| 3 | Confirm that a service-worker notification appears (test button) | Evidence gap | Proposed |
| 4 | Repeat the run on the Android reference phone (Chrome) | Android may allow more in a PWA | Proposed |
| 5 | Verify the C2 phone fixes on the real iPhone | Finding 6 | Proposed |
| 6 | Repeat the coverage lab with a 1 minute standing-still session and a 5 minute pattern walk (and once with a cold start after airplane mode, and once among buildings) | Run 1 had no standing-still session and a short path; needed for accuracy realism (CEP95) and thinning loss | Proposed |
| 6a | Decide how warm-up fixes should be treated by the coverage rules | Finding 1 of the coverage lab; recorded as [OQ-063](../open-questions.md) | Open |
| 7 | Decide whether a foreground-only web searcher is wanted at all | Product question, recorded as [OQ-062](../open-questions.md) | Open |

The prototype code is never reused in the product (spikes rule).
