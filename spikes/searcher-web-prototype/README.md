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
