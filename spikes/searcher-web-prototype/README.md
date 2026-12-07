# searcher-web-prototype

Throwaway prototype (spike, not product code, not built by CI): a single static page that a phone opens to check what a web-based searcher app can do, namely GPS, compass, wake lock, background behavior, notifications, network, storage, and PWA install. It does not talk to any service of this repository. No build step and no dependencies.

## Run

GPS and most sensors need HTTPS, so serve it with Tailscale Serve like the C2 (`deploy/compose/README.md`), on its own port:

```bash
cd spikes/searcher-web-prototype
python3 -m http.server 8090 --bind 127.0.0.1 &
tailscale serve --bg --https=8444 http://127.0.0.1:8090
```

Open `https://<host>.<tailnet>.ts.net:8444` on the phone. Stop with `tailscale serve --https=8444 off`.

## Use

Press the buttons of each card and accept the permission prompts. The key test is the background card: start GPS, lock the screen for a minute, unlock, and read whether fixes continued. For notifications on iPhone, install the page to the home screen first (Share, Add to Home Screen) and open it from there. At the end press "copy JSON report" and paste it back to the developer.

## Coverage lab (GPS analysis for tuning the coverage mechanism)

The "מעבדת כיסוי" card records labelled GPS sessions and applies the rules of ADR-0018 to them with editable settings (defaults of ICD-004: sweep width 20 m, low accuracy 20 m, rejection 50 m, on-foot 10 km/h, gap 120 s / 100 m). It shows accuracy statistics and classes, sampling intervals, fix age, scatter while standing still (CEP50/CEP95), path inflation caused by noise, segments flagged as gap or over-speed, covered area under four assumptions (nominal union, length times width, width minus accuracy, width plus accuracy), a sampling-thinning simulation (every 5 to 60 s), a map of the track, and a plain-language readout. The analysis is in `lab.js` (`SarLab`, pure, testable in Node).

Suggested run: 1 minute standing still in the open (button "עמידה במקום"), then 3 to 5 minutes of walking a straight line or a search pattern ("הליכה"). Also try the GPS options (high accuracy off, cache age) to see what changes. "העתק דוח JSON" now contains the analysis, the readout, and up to 400 raw fixes per session (`coverageLab`).

## Version

The top card shows `page vX · lab vY · file <date>` and checks the server on load and each time the page becomes visible. If it shows a warning, press "עדכן עכשיו" (removes the service worker and caches, then reloads). Raise the version in both `index.html` (`proto-version` meta) and `lab.js` (`LAB_VERSION`) on every change; the report contains it (`version`).
