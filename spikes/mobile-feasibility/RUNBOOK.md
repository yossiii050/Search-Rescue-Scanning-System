# S1-13 Runbook: Mobile Feasibility Spike (iPhone 16 Plus & Android)

This runbook walks the Product Owner step by step through executing the throwaway feasibility spike for **task S1-13** (issue #14, ADR-0010 §5–§6, NFR-402, NFR-501, NFR-502).

> **Throwaway notice:** Everything under `spikes/mobile-feasibility/` is a throwaway experiment. Its code is never reused in the product.
> **Secrets notice:** Never commit your Apple ID, passwords, provisioning profiles, or exported personal location logs to git.

---

## Prerequisites (Windows PC)

- **Node.js 22+** (matches repo `.nvmrc`) and `npm`.
- **GitHub + Codemagic personal account** (free tier: 500 macOS M2 minutes/month — use a **Personal** account, not a Team account, as Codemagic Teams have no free minutes).
- **Devices:**
  - Apple **iPhone 16 Plus** + USB cable + free Apple ID (no paid Apple Developer Program membership).
  - A **mid-range Android phone** + USB cable (with **Developer options > USB debugging** enabled for optional `adb` install and `dumpsys batterystats`).
- **Same Wi-Fi LAN:** Windows PC, iPhone 16 Plus, and Android phone connected to the same home/office Wi-Fi network without client/AP isolation.

---

## Part A: Build & Install (iOS Unsigned IPA + Android APK)

### A.1 Trigger the Codemagic builds

Codemagic reads `codemagic.yaml` **only from the repository root (`/codemagic.yaml`)**. Because this spike stays scoped inside `spikes/mobile-feasibility/` (see `docs/open-questions.md` **OQ-014**), prepare a build branch with `codemagic.yaml` at the root:

```powershell
# From the repository root on Windows PowerShell:
git fetch origin
git switch -c spike/14-codemagic-build origin/task/14-mobile-feasibility-spike
Copy-Item spikes/mobile-feasibility/codemagic.yaml codemagic.yaml
git add codemagic.yaml
git commit -m "chore(spike): place codemagic.yaml at repo root for S1-13 build (#14)"
git push -u origin spike/14-codemagic-build
```

_(If OQ-014 is resolved by moving `codemagic.yaml` to the root on `main`, you can run directly from `main` without the temporary branch.)_

Then in the **Codemagic web UI** (`https://codemagic.io`):

1. Sign in with GitHub into your **Personal** account.
2. Click **Add application** -> **GitHub** -> grant the Codemagic GitHub App access to `yossiii050/Search-Rescue-Scanning-System` -> select **React Native** -> **Finish: Add application**.
3. On the app page, click **Check for configuration file**, select branch `spike/14-codemagic-build`. Codemagic will detect two workflows:
   - `spike-ios-unsigned-dev` (**S1-13 Spike - iOS Unsigned Dev Client (IPA)**)
   - `spike-android-dev-apk` (**S1-13 Spike - Android Dev Client (APK)**)
4. Click **Start new build** -> branch `spike/14-codemagic-build` -> workflow **`spike-ios-unsigned-dev`** -> **Start new build**.
5. When it finishes, download **`SARSpike-dev-unsigned.ipa`** from the **Artifacts** panel on the left.
   - If the build fails, also download `/tmp/xcodebuild_spike_ios.log` and record the failure reason in `REPORT.md`.
6. _(Optional — or build Android locally if you have Android Studio)_ Start a second build with workflow **`spike-android-dev-apk`** and download **`SARSpike-dev.apk`**.

### A.2 Windows iOS sideloading tool comparison: Sideloadly vs AltStore

Both tools can sign and install an unsigned `.ipa` on an iPhone 16 Plus from Windows using a **free Apple ID** (CON-5, CON-6).

| Criterion                                   | **Sideloadly (Recommended)**                                                                                                  | **AltStore (with AltServer)**                                                            |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Direct unsigned `.ipa` install from Windows | Yes — drag & drop `.ipa`, sign and install in one step                                                                        | Indirect — first install AltStore onto iPhone, then send `.ipa` to AltStore on the phone |
| Free Apple ID 3-app limit impact            | Uses **1 of 3** slots (only our spike app)                                                                                    | Uses **2 of 3** slots (AltStore itself + our spike app)                                  |
| 7-day expiry refresh                        | Automatic Wi-Fi/USB refresh via Sideloadly Daemon (or re-run Sideloadly with the same Apple ID)                               | Automatic Wi-Fi refresh via AltServer + AltStore app                                     |
| Windows prerequisites                       | **Non-Microsoft-Store** web installers of iTunes and iCloud (`sideloadly.io` provides direct Apple links)                     | **Non-Microsoft-Store** web installers of iTunes and iCloud                              |
| License / privacy                           | Free closed-source binary; Apple ID goes to Apple servers; Local Anisette avoids sending even metadata to Sideloadly's server | Open source (AGPL); Apple ID goes to Apple servers                                       |
| Best fit for S1-13                          | **Best fit** — fastest path for a single unsigned CI IPA                                                                      | Better if managing multiple sideloaded apps long-term                                    |

**Recommendation:** Use **Sideloadly** for S1-13.

**Apple free Apple ID limits (both tools):**

- **7-day validity:** Sideloaded apps stop launching after 7 days. Re-signing with the same Apple ID and bundle ID refreshes the 7-day clock without wiping local SQLite data.
- **3 active apps** per device and **10 unique App IDs per 7 days**.
- **Developer Mode** must be enabled on iOS 16+ (including iPhone 16 Plus).

### A.3 Sideload `SARSpike-dev-unsigned.ipa` onto the iPhone 16 Plus (Sideloadly)

1. **Install Apple drivers (web versions only):**
   - If you have iTunes or iCloud from the **Microsoft Store**, uninstall them first.
   - Go to `https://sideloadly.io/` and download Sideloadly for Windows (64-bit) plus the linked **Apple web installers** for **iTunes** and **iCloud**. Install iTunes and iCloud, then reboot Windows if prompted.
2. **Connect iPhone 16 Plus via USB:**
   - Unlock the iPhone and tap **Trust** when prompted ("Trust This Computer?").
   - Open iTunes once to verify the iPhone is recognized. _(Optional for wireless refresh: in iTunes -> Device -> Summary -> check "Sync with this iPhone over Wi-Fi" -> Apply.)_
3. **Sign and install with Sideloadly:**
   - Open **Sideloadly**.
   - Verify your **iPhone 16 Plus** appears in the **iDevice** dropdown.
   - Drag and drop **`SARSpike-dev-unsigned.ipa`** onto the IPA icon.
   - Enter your **free Apple ID** email (entered locally only — never share or commit it).
   - _(Optional)_ Click **Advanced options** -> keep **Normal install**; ensure **Automatic refresh** is checked if you want background re-signing within 7 days.
   - Click **Start**. Enter your Apple ID password and 2FA code when prompted by Apple.
   - Wait until the status shows **`Done.`**.
4. **Trust the developer certificate & enable Developer Mode on the iPhone:**
   - On the iPhone, go to **Settings > Privacy & Security > Developer Mode** -> turn **ON** -> confirm **Restart** -> after reboot, confirm **Turn On** and enter your passcode. _(Note: the Developer Mode toggle may only appear after the first sideloaded app is installed.)_
   - Go to **Settings > General > VPN & Device Management** -> tap your Apple ID under **Developer App** -> tap **Trust** -> confirm **Trust**.
5. **Launch `SAR Spike`:**
   - Tap the **SAR Spike** icon on the Home screen.
   - When iOS prompts **"SAR Spike" would like to find and connect to devices on your local network**, tap **Allow** (required for Part B LAN JS updates).
   - Record pass/fail and any issues in `REPORT.md` row **(a)**.

### A.4 Install `SARSpike-dev.apk` on Android

Choose either method:

- **Via USB (`adb`):**
  ```powershell
  adb devices
  adb install -r path\to\SARSpike-dev.apk
  ```
- **Without `adb`:** Copy `SARSpike-dev.apk` to the Android phone, open it in the Files app, allow installing from that source if prompted, and install.

---

## Part B: JS Updates Over LAN From Windows Without Rebuilding

Verified against Expo CLI docs (`https://docs.expo.dev/more/expo-cli/` and `https://docs.expo.dev/develop/development-builds/use-development-builds/`).

### B.1 Start the Expo development server on Windows

1. Confirm your Windows PC and phone are on the **same Wi-Fi network**.
2. On Windows, ensure your Wi-Fi network profile is set to **Private** (Settings > Network & internet > Wi-Fi > your network > Private network), and allow **Node.js** / TCP port **8081** through Windows Defender Firewall when prompted.
3. Find your Windows Wi-Fi IPv4 address:
   ```powershell
   ipconfig
   ```
   Look under **Wireless LAN adapter Wi-Fi** for `IPv4 Address` (for example `192.168.1.42`).
4. Install dependencies once and start Metro in development-client LAN mode:
   ```powershell
   cd spikes/mobile-feasibility
   npm ci
   npx expo start --dev-client
   ```
   _(Expo CLI serves over LAN on port `8081` by default.)_
5. **If Metro prints the wrong IP** (common on Windows when WSL, Hyper-V, Docker, or a VPN adapter is present — e.g., `172.x.x.x`), stop Metro (`Ctrl+C`) and set `REACT_NATIVE_PACKAGER_HOSTNAME` explicitly to your Wi-Fi IPv4 address:
   ```powershell
   # PowerShell:
   $env:REACT_NATIVE_PACKAGER_HOSTNAME = "192.168.1.42"
   npx expo start --dev-client
   ```
   _(In Command Prompt / CMD: `set REACT_NATIVE_PACKAGER_HOSTNAME=192.168.1.42 && npx expo start --dev-client`)_

### B.2 Connect the installed development client

1. Open **SAR Spike** on the iPhone 16 Plus (and repeat on Android).
2. On the Expo Dev Client launcher screen, connect using any of:
   - Tap the auto-discovered development server under **Development servers**.
   - Or tap **Enter URL manually** and type `http://<YOUR_WIFI_IPV4>:8081` (for example `http://192.168.1.42:8081`), then tap **Connect**. _(Manual URL entry works reliably even if Sideloadly modified the app's bundle ID.)_
   - Or scan the QR code shown in the Windows terminal.
3. Wait for the JS bundle to load. You should see the dark **SAR S1-13 Mobile Feasibility Spike** screen with the blue banner:
   ```
   JS Reload Check: v1
   ```

### B.3 Prove live JS update without rebuilding

1. Leave the app open on the phone.
2. On Windows, open `spikes/mobile-feasibility/App.tsx` and change line:
   ```ts
   const LAN_JS_CHECK_MARKER = 'JS Reload Check: v1';
   ```
   to:
   ```ts
   const LAN_JS_CHECK_MARKER = 'JS Reload Check: v2';
   ```
   and **save the file**.
3. Verify that the phone screen updates automatically to **`JS Reload Check: v2`** via Fast Refresh (or press `r` in the Windows terminal / shake the phone -> **Reload**).
4. Record pass/fail (for both iPhone and Android) in `REPORT.md` row **(b)**.
5. Revert `LAN_JS_CHECK_MARKER` back to `'JS Reload Check: v1'` before committing results.

_(Troubleshooting: if LAN is blocked by a strict router firewall, you can test connectivity with `npx expo start --dev-client --tunnel` as a diagnostic, but note in `REPORT.md` whether direct LAN worked because S1-13 specifically checks LAN.)_

---

## Part C: Background Location Run (iPhone 16 Plus & Android)

### C.1 Duration choice

- **Baseline requirement:** ADR-0010 §5, issue #14, and NFR-502 specify a **4-hour (240 min)** background run.
- **Product Owner spike adjustment:** A shorter run (**30 to 60 minutes**) is acceptable for this feasibility spike. The app lets you choose `5m` (quick smoke test), `30m`, `60m`, `240m (4h)`, or any custom number of minutes.
- **Important:** Record the **exact duration** you actually ran in `REPORT.md`, and keep track of **OQ-013** in `docs/open-questions.md`.

### C.2 Pre-run device setup

**Both platforms:**

1. Charge to a comfortable level (e.g. > 50%), then **disconnect the charger/USB cable** before starting.
2. Disable Low Power Mode (iOS) / Battery Saver (Android).
3. Ensure Location Services / GPS are **ON** with **Precise Location** enabled.
4. Load the app from Metro over LAN (Part B) so the spike screen is visible. _(Once loaded into memory, the JS bundle stays running while the screen is off even if you walk away from Wi-Fi — do not force-close the app during the run.)_
5. Tap **Request Permissions** inside the app:
   - **iOS:** Grant **"Allow While Using App"** first, then **"Change to Always Allow"** when prompted (or tap **Open Settings** -> **Location** -> **Always** + **Precise Location: ON**).
   - **Android:** Grant precise foreground location first, then **"Allow all the time"** in system settings, and allow **Notifications** (required for the Android foreground service notification).
   - **Android battery optimization (mandatory, matching FR-304 AC 1):** Go to **Settings > Apps > SAR Spike > Battery** (exact wording varies by OEM, see `https://dontkillmyapp.com`) and select **Unrestricted** / **Don't optimize**.
6. Verify Section 1 of the app shows:
   - `Location services: ON`
   - `Foreground permission: GRANTED`
   - `Background permission: GRANTED`

### C.3 Execute the run

1. _(Android optional — recommended for Part D)_ Reset Android battery stats via USB (see Part D.2), then **unplug the USB cable**.
2. In Section 2 (**Run Configuration**), select your target duration (e.g., **30m** or **60m**).
3. Record the **start time** and the **OS status-bar battery %** on paper or in `REPORT.md`.
4. Tap **Start Run**.
5. Wait **10–15 seconds** with the app open to confirm:
   - `Status` is **`RUNNING`**.
   - `Sample count` rises to `1+` (verifying initial GPS fix).
   - **Android:** The persistent notification **"SAR S1-13 Location Spike"** appears in the status bar.
   - **iOS:** Press the Home gesture to background the app and confirm the **blue location indicator** appears in the status bar / Dynamic Island.
6. **Turn the screen OFF** (press the side/power button).
7. Leave the phone unplugged in your **pocket** (ideal: walking or normal movement, outdoors or near a window) or on a **desk** (note which condition you used in `REPORT.md`; indoor desks may produce worse accuracy or fewer satellite fixes, which is still valuable to record).
8. Do **not** wake or unlock the phone during the run.

### C.4 Finish and export

1. After the configured duration has elapsed (plus ~1 minute margin), unlock the phone and open **SAR Spike**.
2. The background task automatically marks the run **`COMPLETED`** and stops location updates once the target duration elapses. If `Status` is still `RUNNING` (for example if the OS stopped delivering updates before the end time), tap **Stop Run** now.
3. Immediately note the **OS status-bar battery %** and read Section 3 (**Live Metrics & Gap Report**):
   - `Elapsed / Target`
   - `Sample count`
   - `Longest gap` (seconds)
   - `Gaps > 120 s (NFR-402)` — **Pass = `0` (and `Sample count > 0`)**
   - `Battery (now / start)` and `Est. battery drain`
4. Tap **Export JSON** (and optionally **Export CSV**) to save or share the export file to your PC/Files app for inspection.
   - Exports include only timestamps, recorded-at timestamps, accuracy (meters), gap summary, and battery stats (no latitude/longitude).
5. Fill in the results in `spikes/mobile-feasibility/REPORT.md`.

---

## Part D: Battery Measurement Method

NFR-501 initial target: **`<= 8%` battery per hour** (screen off, measured over 2 hours in SRS).

### D.1 Primary method (iPhone 16 Plus and Android)

1. Disconnect charger completely before starting.
2. Record **Start OS battery %** from the phone's status bar / Settings right before tapping **Start Run**.
3. Record **End OS battery %** right after stopping the run.
4. Calculate total device drain rate:
   ```
   drain_pct_per_hour = (start_pct - end_pct) / (elapsed_minutes / 60)
   ```
5. **iOS note:** `UIDevice.batteryLevel` (used by `expo-battery` inside the app) reports in **5% increments** on iOS, which is too coarse for a 30–60 minute run. Always use the **iOS Settings > Battery** percentage (1% resolution) for the primary figure, and also check **Settings > Battery > Battery Usage By App** for the exact hour bucket to record the percentage attributed to **SAR Spike** vs total device drain.

### D.2 Recommended Android precision method (`adb shell dumpsys batterystats`)

Recommended on Android to separate **SAR Spike**'s GPS/CPU power draw from unrelated OS background activity (especially helpful on shorter 30–60 minute runs):

1. Connect the Android phone via USB and verify ADB sees it:
   ```powershell
   adb devices
   ```
2. Reset accumulated battery history right before the run:
   ```powershell
   adb shell dumpsys batterystats --reset
   ```
3. **Unplug the USB cable** so the phone runs purely on battery.
4. Run Part C (Start Run -> screen off -> wait full duration -> Stop Run).
5. Reconnect the USB cable immediately after stopping and dump the stats:
   ```powershell
   adb shell dumpsys batterystats --charged com.sar.mobilefeasibilityspike > android-batterystats-app.txt
   adb shell dumpsys batterystats --charged > android-batterystats-full.txt
   ```
6. Inspect `android-batterystats-full.txt` around **`Estimated power use (mAh):`** and find the UID belonging to `com.sar.mobilefeasibilityspike` (shown at the top of `android-batterystats-app.txt`):
   - Record **app-attributed mAh** (and % of battery capacity, e.g. `app_mAh / rated_battery_mAh * 100 / hours`).
   - Record **GPS active time** and **total device discharge %** during the unplugged interval.
   - Enter both the total device `%/hr` and the `dumpsys` app-attributed estimate in `REPORT.md` row **(d)**.
