# S1-13 Report: iPhone and Android Feasibility Spike

| Field                | Value                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Task                 | S1-13 (GitHub issue #14)                                                                                                                 |
| Branch               | `task/14-mobile-feasibility-spike`                                                                                                       |
| Spike app location   | `spikes/mobile-feasibility/` (throwaway; never reused in the product)                                                                    |
| Related docs         | ADR-0010 (§5, §6), ADR-0012 (§4), vision A-5, A-6, R-2, R-3, CON-4–6; SRS NFR-402, NFR-501, NFR-502; architecture DD-6, DD-7, AR-1, AR-2 |
| Runbook              | [`spikes/mobile-feasibility/RUNBOOK.md`](./RUNBOOK.md)                                                                                   |
| Overall spike status | **Not run yet** (awaiting Product Owner execution on physical devices)                                                                   |

> **Honesty notice:** All device test rows below are marked **`Not run yet`**. The remote agent environment has no macOS host, no physical iPhone 16 Plus, and no physical Android device. No results have been simulated or invented.

> **Duration deviation note (Product Owner decision):** Issue #14, ADR-0010 §5, and SRS NFR-502 specify a **4-hour (240 min)** background run. For this feasibility spike, the Product Owner approved using a shorter configurable duration (for example **30 to 60 minutes**). Record the exact duration actually used in the tables below. Whether the 4-hour requirement is waived for the spike or only deferred until the mobile sprint is tracked as an open question in [`docs/open-questions.md`](../../docs/open-questions.md) (**OQ-013**).

---

## 1. Summary Pass/Fail Matrix

| Check                                                  | Requirement / Target                                                                                                                                                 | Platform             | Status          | Evidence / Notes                                                                                  |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------- | ------------------------------------------------------------------------------------------------- |
| **(a) iOS unsigned build & Windows sideload**          | Unsigned IPA built on Codemagic free tier (`mac_mini_m2`) and installed on iPhone 16 Plus with free Apple ID via Windows sideloading tool (Sideloadly recommended)   | iOS (iPhone 16 Plus) | **Not run yet** | _Fill in: Codemagic build ID/duration, sideloading tool used, 7-day expiry noted_                 |
| **(a-android) Android dev-client build & install**     | Debug APK built on Codemagic (`spike-android-dev-apk`) or locally and installed on Android test device                                                               | Android              | **Not run yet** | _Fill in: build method, install method_                                                           |
| **(b) JS updates over LAN without rebuilding**         | `npx expo start --dev-client` on Windows serves JS edit (`v1` -> `v2`) over LAN to installed dev client without rebuilding IPA/APK                                   | iOS (iPhone 16 Plus) | **Not run yet** | _Fill in: LAN IP/URL used, Fast Refresh / reload result_                                          |
| **(b-android) JS updates over LAN without rebuilding** | Same verification on Android dev client                                                                                                                              | Android              | **Not run yet** | _Fill in: LAN IP/URL used, Fast Refresh / reload result_                                          |
| **(c) Background location continuity — iOS**           | Screen off, 5 s sampling interval, charger disconnected. **Pass = no gap longer than 120 s** (NFR-402) and `sampleCount > 0`                                         | iOS (iPhone 16 Plus) | **Not run yet** | _Fill in: actual duration used (note deviation from 4 h if < 240 min), max gap (s), gaps > 120 s_ |
| **(c) Background location continuity — Android**       | Screen off, 5 s sampling interval, charger disconnected, foreground service + battery exemption. **Pass = no gap longer than 120 s** (NFR-402) and `sampleCount > 0` | Android              | **Not run yet** | _Fill in: actual duration used (note deviation from 4 h if < 240 min), max gap (s), gaps > 120 s_ |
| **(d) Battery consumption — iOS**                      | Measure `% / hour` over the background run (NFR-501 initial target: `<= 8% / hour` over 2 h)                                                                         | iOS (iPhone 16 Plus) | **Not run yet** | _Fill in: OS battery start/end %, `% / hr`, iOS Battery Settings app attribution_                 |
| **(d) Battery consumption — Android**                  | Measure `% / hour` over the background run (NFR-501 initial target: `<= 8% / hour` over 2 h; optional `adb shell dumpsys batterystats`)                              | Android              | **Not run yet** | _Fill in: OS battery start/end %, `% / hr`, `dumpsys batterystats` app mAh if collected_          |

---

## 2. Device & Run Details (Fill In After Testing)

### 2.1 iPhone 16 Plus (Reference Device 1)

| Field                                                   | Value                                                  |
| ------------------------------------------------------- | ------------------------------------------------------ |
| Device model                                            | _iPhone 16 Plus (confirm exact model identifier)_      |
| OS version                                              | _Not run yet (e.g., iOS 18.x)_                         |
| Sideloading tool & version                              | _Not run yet (e.g., Sideloadly x.y.z)_                 |
| Build artifact & Codemagic build time                   | _Not run yet_                                          |
| Run date & start/end time (UTC)                         | _Not run yet_                                          |
| Actual duration tested (minutes)                        | _Not run yet (note deviation from 240 min if shorter)_ |
| Test condition (pocket walking / pocket indoors / desk) | _Not run yet_                                          |
| Sampling interval configured                            | `5 s`                                                  |
| Total samples recorded                                  | _Not run yet_                                          |
| Maximum gap length (seconds)                            | _Not run yet_                                          |
| Count of gaps > 120 s                                   | _Not run yet_                                          |
| Pass/Fail for (c) (no gap > 120 s)                      | **Not run yet**                                        |
| OS battery % before / after                             | _Not run yet_                                          |
| Computed total battery drain (`% / hour`)               | _Not run yet_                                          |
| iOS Settings > Battery app attribution                  | _Not run yet_                                          |
| Export file verified (JSON / CSV)                       | _Not run yet_                                          |
| Observations / anomalies                                | _Not run yet_                                          |

### 2.2 Mid-Range Android Phone (Reference Device 2)

| Field                                                         | Value                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------ |
| Device model                                                  | _Not run yet (record manufacturer + model; see architecture §1.4)_ |
| OS version                                                    | _Not run yet (e.g., Android 14 / 15)_                              |
| Battery optimization setting applied                          | _Not run yet (Unrestricted / exempted)_                            |
| Build method (Codemagic APK / local)                          | _Not run yet_                                                      |
| Run date & start/end time (UTC)                               | _Not run yet_                                                      |
| Actual duration tested (minutes)                              | _Not run yet (note deviation from 240 min if shorter)_             |
| Test condition (pocket walking / pocket indoors / desk)       | _Not run yet_                                                      |
| Sampling interval configured                                  | `5 s`                                                              |
| Total samples recorded                                        | _Not run yet_                                                      |
| Maximum gap length (seconds)                                  | _Not run yet_                                                      |
| Count of gaps > 120 s                                         | _Not run yet_                                                      |
| Pass/Fail for (c) (no gap > 120 s)                            | **Not run yet**                                                    |
| OS battery % before / after                                   | _Not run yet_                                                      |
| Computed total battery drain (`% / hour`)                     | _Not run yet_                                                      |
| `adb shell dumpsys batterystats` app drain (mAh & `% / hour`) | _Not run yet_                                                      |
| Export file verified (JSON / CSV)                             | _Not run yet_                                                      |
| Observations / anomalies                                      | _Not run yet_                                                      |

---

## 3. Local Pre-Device Verification (Completed by Agent)

Verified on Linux before handing off to the Product Owner:

| Check                                 | Command                                                                                                                                                                                                                                                                                                               | Result                                                     |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| TypeScript strict typecheck           | `npm run typecheck` (inside `spikes/mobile-feasibility`)                                                                                                                                                                                                                                                              | **Passed** (0 errors)                                      |
| Pure gap analysis & export unit tests | `npm test` (inside `spikes/mobile-feasibility`)                                                                                                                                                                                                                                                                       | **Passed** (14/14 tests in `src/gap-analysis.test.ts`)     |
| Expo project health checks            | `npx expo-doctor`                                                                                                                                                                                                                                                                                                     | **Passed** (20/20 checks passed)                           |
| Native project generation dry run     | `npx expo prebuild --no-install --clean` (verified `SARSpike.xcodeproj`, `SARSpike.xcscheme`, `Info.plist` `UIBackgroundModes: location` & `NSLocalNetworkUsageDescription`, `AndroidManifest.xml` `FOREGROUND_SERVICE_LOCATION` & `ACCESS_BACKGROUND_LOCATION`; generated `ios/` & `android/` deleted before commit) | **Passed**                                                 |
| Metro JS bundle export check          | `npx expo export --platform ios --platform android` (output deleted before commit)                                                                                                                                                                                                                                    | **Passed** (Android 666 modules, iOS 668 modules)          |
| Not verified in agent environment     | Codemagic macOS Xcode compile, CocoaPods install, Windows Sideloadly install, LAN Metro-to-phone connection, real GPS background continuity, real battery drain                                                                                                                                                       | **Not run (no Mac, no Windows host, no physical devices)** |

---

## 4. Decision & Fallback Feed (ADR-0010 §6, DD-6, DD-7)

- **Outcome status:** **Pending device results.**
- **If (a) or (b) fails on iOS:** Follow ADR-0010 §6 fallback — continue on Android only until the mobile sprint, and arrange a Mac + paid Apple Developer account before the mobile sprint (revising CON-5 and CON-6 at that time; DD-7).
- **If (c) fails on either platform (any gap > 120 s):** Follow ADR-0010 §6 — move the background location implementation behind `LocationProvider` (ADR-0011) to a custom native module via Expo Modules API (DD-6).
- **Duration follow-up:** Resolve **OQ-013** in `docs/open-questions.md` on whether a full 4-hour run (NFR-502) is waived for S1-13 or deferred to the mobile sprint.
