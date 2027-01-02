# @sar/field-web

Interim web field client (ADR-0026): an installable PWA for the iPhone and other phones, **foreground only**. It shows the searcher's own track and status, sends location and priority events through the `FieldGateway` port, and never claims background operation (NFR-502) or the battery target (NFR-501). The React Native app (ADR-0010) stays the product field app.

Rules: [docs/conventions/field-web.md](../../docs/conventions/field-web.md). Visual spec: [docs/design/field-web-direction.md](../../docs/design/field-web-direction.md). Plan: [docs/backlog/sprint-08.md](../../docs/backlog/sprint-08.md).

```bash
npm run dev -w @sar/field-web         # http://localhost:5174 (strict port)
npm test -w @sar/field-web            # Vitest + Testing Library (includes the architecture rule tests)
npm run lint -w @sar/field-web        # ESLint, Stylelint, dependency-cruiser, knip, contrast check
npm run build -w @sar/field-web       # type-check and production build
npm run test:pwa -w @sar/field-web    # build, serve, and check manifest and service worker in WebKit (393 x 852)
npm run generate:icons -w @sar/field-web   # regenerate public/icons from the inline mark (WebKit)
```

To reach the dev server from a phone, proxy it with Tailscale Serve (`deploy/compose/README.md`); `*.ts.net` hosts are accepted, more through `FIELD_ALLOWED_HOSTS`. `scripts/field-serve.sh` sets the variables for the iPhone and prints the `tailscale serve` command and the URL; the demo on the iPhone: [field web app demo runbook](../../docs/runbooks/field-web-demo.md).

## Offline buffer capacity (NFR-301, NFR-302)

Reports are kept in IndexedDB, one record per report, until the server answers their batch. The app sets no cap of its own, so the limit is the browser's storage quota (persistent storage is requested, ADR-0026 rule 6). The tested figure is 8 hours offline at the default 2 s sampling interval (14,400 reports, uploaded in batches of 500) and a 30-minute outage with an app restart in it: `src/core/offline-buffer.test.ts`. The measurement on a real phone is still to be done.

## Structure

```
src/core/       device logic (plain TypeScript); public API core/index.ts, hooks core/react.ts; platform/ holds the browser adapters
src/features/   screens (UI lane); features/<name>/index.ts
src/ui/         primitives, icons, tokens (styles/tokens.css), global CSS
src/map/        the only importer of maplibre-gl
src/app/        routes (one placeholder per screen of the direction doc), providers, language switch, service-worker registration
public/         manifest.webmanifest, sw.js, icons/
```

## Starting points owned by the UI lane

`src/ui/styles/tokens.css`, `src/ui/styles/global.css`, `src/ui/styles/contrast-pairs.json`, and `public/icons/**`
were written by the skeleton lane (S8-01) as **starting points**. From the gate on they belong to the UI lane, which
is expected to restyle all of them; nothing in `src/core` depends on their values.

The visual direction will change: the Product Owner has not chosen it yet (OQ-096). The UI lane starts from sketch B's
hero screen and keeps every visual value in design tokens and primitives, so a restyle stays cheap. Every screen of an
Exercise incident carries a compact EXERCISE tag that cannot be dismissed (FR-217, OQ-095).

The core's public API (stores, commands, hooks) is described in [src/core/README.md](src/core/README.md).
