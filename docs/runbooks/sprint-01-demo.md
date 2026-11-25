# Sprint 1 Demo Runbook

| Field | Value |
|---|---|
| Task | S1-14 (#15) |
| Demo script | [sprint-01.md](../backlog/sprint-01.md) §2 |
| Audience | Product Owner or any developer starting from a clean machine |
| Time | About 10 minutes to set up, 5 minutes to run (3 of them waiting for the silent searcher) |

What the demo shows: a dark 3D C2 map with terrain, 40 simulated searchers moving from a recorded, contract-valid feed, one of them going silent, selection and focus, Hebrew with right-to-left layout, the FPS measurement. It uses recorded data only: there is no backend, no coverage, and no login in Sprint 1.

## 1. What you need

| Item | Notes |
|---|---|
| Node.js 22 | `node -v` must print `v22.x` (`.nvmrc`) |
| Git | to clone the repository |
| Chrome (or another current Chromium browser) | with hardware acceleration on (`chrome://gpu` shows WebGL "Hardware accelerated") |
| Internet access | the map tiles and terrain come from OpenFreeMap and Mapterhorn (hosted services, accepted for Sprint 1 and synthetic exercises only, OQ-012) |

Docker and .NET are not needed for this demo.

## 2. Start

From a terminal in the folder where the repository should live (Linux, macOS, or Git Bash):

```bash
git clone https://github.com/yossiii050/Search-Rescue-Scanning-System.git
cd Search-Rescue-Scanning-System
npm ci
npm run build -w @sar/contracts
npm run build -w @sar/fixture-gen
cp apps/c2-web/.env.example apps/c2-web/.env.local
mkdir -p apps/c2-web/public/fixtures
npx sar-fixture-gen --start-time "$(node -e 'console.log(new Date().toISOString())')" --out apps/c2-web/public/fixtures/demo.json
npm run dev -w @sar/c2-web
```

In Windows PowerShell, replace the folder, copy, and fixture lines with:

```powershell
Copy-Item apps\c2-web\.env.example apps\c2-web\.env.local
New-Item -ItemType Directory -Force apps\c2-web\public\fixtures | Out-Null
$now = node -e "console.log(new Date().toISOString())"
npx sar-fixture-gen --start-time $now --out apps\c2-web\public\fixtures\demo.json
```

The dev server prints its address, normally `http://localhost:5173`. If port 5173 is busy it takes the next free one (5174, 5175, ...): use the address it prints.

The `.env.local` file and the `fixtures` folder are git-ignored. The first start takes a few seconds while Vite prepares its dependencies.

## 3. Fixture selection

The app plays one fixture file: `apps/c2-web/public/fixtures/demo.json` (`VITE_MOCK_FIXTURE_URL`). Generate it again before every demo, with the start time set to the present, so that "time since last update" is meaningful (OQ-014). Playback starts when the incident page opens, and the recording does not loop: a 30-minute fixture is a 30-minute demo.

| Want | Command |
|---|---|
| Default demo (40 searchers, 30 minutes, Negev) | the command in §2 |
| 50 searchers, 60 minutes | add `--count 50 --duration-min 60` |
| Another place or area size | add `--center 31.7,35.2 --radius-m 800` (`lat,lon`; radius in meters) |
| Another scenario | add `--seed other-name` (a different seed gives different walks and a different incident id) |

All options are in [tools/fixture-gen/README.md](../../tools/fixture-gen/README.md). The same seed with the same options gives a byte-identical file.

**The incident address.** The incident list screen is not built yet (Sprint 2), so open the incident by its address: `http://localhost:5173/incidents/<incidentId>`. With the default seed the id is always:

```text
abaff4db-13f0-4382-9254-b965b2f84827
```

so the default demo address is `http://localhost:5173/incidents/abaff4db-13f0-4382-9254-b965b2f84827`. With another seed, read the id from the file:

```bash
node -e "console.log(require('./apps/c2-web/public/fixtures/demo.json').snapshots.operations.incident.incidentId)"
```

Any file that passes `node packages/contracts/dist/cli.js <file>` can be used as a fixture.

## 4. Run the demo script

Open the incident address in Chrome, window about 1440×900 or larger. Wait for the map to draw (a few seconds). Each step below is a step of the demo script (sprint-01.md §2).

| # | Do | You should see |
|---|---|---|
| 1 | Open the incident address | The orange **EXERCISE** banner ("Exercise incident: this is not a real operation") under the header, and the incident screen. The banner cannot be closed. The home page (`/`) has no banner. ![Overview](img/01-overview.png) |
| 2 | Drag with the left button to pan, with the right button (or Shift + arrow keys) to rotate and tilt, wheel to zoom | Dark terrain with visible relief when tilted. The keyboard works too: arrow keys pan, plus and minus zoom, Shift + arrows rotate and tilt. |
| 3 | Watch the searchers for about 2 minutes | 40 blue markers moving smoothly inside the yellow search-area circle (white diamond: the primary reference point). About **1 minute 43 seconds** after opening, **Sim-02** changes in the list from "OK" to **"No comms"** (about 11 and a half minutes after opening it becomes "Lost contact"). The marker of a silent searcher changes shape. ![No comms](img/02-no-comms.png) |
| 4a | Click a searcher marker on the map | The searcher is highlighted in the list on the right and the details panel opens (state, communication, last update, position, accuracy, battery). "Last update" counts up live. ![Selected on the map](img/03-selected-on-map.png) |
| 4b | Click a name in the list | The same panel opens and the marker is highlighted on the map. Close the panel with the × button. |
| 4c | Press **Focus on participant** in the panel | The camera moves to that searcher. |
| 4d | Press **Focus on the search area** | The camera shows the whole circle, north up and looking straight down. ![Search area](img/04-search-area-focus.png) |
| 5 | Choose **עברית** in the language selector (top corner) | The layout flips to right-to-left and all texts become Hebrew, **without reloading** the page. Choose **English** to flip back. ![Hebrew](img/05-hebrew-rtl.png) |
| 6 | Show the FPS measurement and the spike report | FPS: [docs/performance/c2-rendering.md](../performance/c2-rendering.md) (all scenarios above 60 FPS on the reference workstation). Spike report: the Sprint 1 mobile feasibility spike (S1-13) is a separate task; its report is `spikes/mobile-feasibility/REPORT.md` when that task is merged. |

To run the FPS measurement live (needs Chrome; about 1.5 minutes; do not touch the mouse while it runs), keep the dev server running and, in a second terminal in `apps/c2-web`:

```bash
node scripts/measure-fps.ts --headed --channel chrome --out ../../docs/performance/results-reference-demo.json
```

Add `--url http://localhost:<port>` if the server is not on 5173. The method is in the performance document.

## 5. If something does not work

| Problem | Cause and fix |
|---|---|
| The incident screen says the incident cannot be shown | The fixture is missing or invalid: redo the fixture command of §2 and check that `apps/c2-web/public/fixtures/demo.json` exists. |
| A blank page or "VITE_FEED must be..." error | `.env.local` is missing: copy `.env.example` as in §2, then restart the dev server. |
| `npm ci` fails | Node is not 22: `node -v`. |
| `sar-fixture-gen: not found` | Run `npm ci` and `npm run build -w @sar/fixture-gen` again. |
| The map is gray or has no terrain | No internet or the tile hosts are blocked: open `https://tiles.openfreemap.org/planet` in the browser. |
| The map is very slow | Hardware acceleration is off: check `chrome://gpu`. |
| "Time since last update" shows minutes or hours at the start | The fixture was generated with an old start time: generate it again. |
| No "No comms" after 2 minutes | The page was reloaded (playback restarts at each load, so wait 2 minutes from the last load), or the fixture has another seed or participant count. |
| Port 5173 is taken | Use the address the dev server prints. |

## 6. How this runbook was checked

The steps of §2 to §4 were followed on a fresh clone of the repository in a new folder of a Linux container (Node 22; `npm ci` from scratch, no previous build, no `.env`), and the demo script was driven with a scripted headless Chromium (software rendering): the EXERCISE banner shows, Sim-02 is "OK" early in the run and turns "No comms" after about 103 seconds, a click on a map marker opens the details panel of that searcher, "Focus on participant" and "Focus on the search area" move the camera, and the language switch gives right-to-left layout without a page reload. The screenshots above come from that run. The visual quality at 60 FPS (smooth movement, relief) was not judged in that environment: judge it on the demo machine. The PowerShell variant of §2 was not run in that environment; the same commands were used on the Windows reference workstation for the FPS measurement (S1-12).
