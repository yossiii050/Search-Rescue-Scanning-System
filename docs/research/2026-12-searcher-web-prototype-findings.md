# Searcher web prototype: findings (2026-12-07)

A throwaway page ([`spikes/searcher-web-prototype/`](../../spikes/searcher-web-prototype/README.md)) checked what a browser-based searcher app can do on a real phone. It is a spike: it informs decisions, it does not change one. It does not modify ADR-0010, any ICD, or the SRS.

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
| 6 | Run the new coverage lab (standing 1 min, walking 3 to 5 min) and use its report to tune accuracy and speed rules and the sampling interval | Prototype updated 2026-12-07; first reading from a synthetic test: with about 5 m noise at 1 fix/s, most segments exceed the 10 km/h on-foot threshold, so the per-segment speed rule is noise-dominated (to be confirmed with real data) | Proposed |
| 7 | Decide whether a foreground-only web searcher is wanted at all | Product question, recorded as [OQ-062](../open-questions.md) | Open |

The prototype code is never reused in the product (spikes rule).
