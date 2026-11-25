# C2 Rendering Performance (S1-12, NFR-106)

| Field | Value |
|---|---|
| Task | S1-12 (#13) |
| Requirement | NFR-106: at least 30 FPS (target 60) during pan, zoom, and live updates at MVP capacity, measured on the reference C2 workstation with all MVP layers on |
| Reference workstation | architecture §1.4: Intel Core i7-12700, AMD Radeon RX 6700 XT (12 GB), 32 GB RAM, Google Chrome (version recorded at each run) |
| Status | **Method and tool done. The measurement on the reference workstation is pending** (section 4). Section 5 is a baseline from a cloud container with software rendering: it is **not** a result for NFR-106. |

## 1. What is measured

The C2 incident screen with the Sprint 1 layers all on (participants, search area, reference point), 50 simulated participants (the maximum of the fixture generator, S1-06), a 3D tilted view (the default pitch of 60°) with terrain, and the recorded feed playing live. Four scenarios of 10 seconds each, run one after another in one page:

| Scenario | Input | What it loads |
|---|---|---|
| `live-idle` | none | live playback only: marker glides and layer updates, camera still |
| `pan` | left-button drag in circles | map redraw while moving, with live updates |
| `zoom` | wheel in and out around the center | tile loading, terrain, marker re-projection |
| `rotate-tilt` | right-button drag in circles | rotate and tilt with terrain and 50 markers on the surface |

Input comes from scripted mouse events (Playwright), so every run is the same motion.

## 2. How the frame rate is taken

The script `apps/c2-web/scripts/measure-fps.ts` records the time between consecutive `requestAnimationFrame` callbacks in the page during each scenario. From those frame times it reports:

- **Average FPS** = frames divided by the sum of frame times. This is the figure compared with NFR-106: **at least 30 required, 60 target**.
- **1 % low FPS**: the frame rate of the slowest 1 % of frames. It shows stutter that an average hides. It is reported, not part of the pass rule.
- Frame time p50, p95, and max, and the number of frames longer than 33 ms.
- Main-thread time and script time per frame (Chrome DevTools Protocol `Performance.getMetrics`: `TaskDuration`, `ScriptDuration`). These show where the time goes.

The result of a scenario is **required** when the average is at least 30 FPS, **target** when it is at least 60, and **below** otherwise. NFR-106 is met when every scenario is at least required. A display refresh rate under 60 Hz limits what the page can reach, so the report records the browser, the GPU string, the device pixel ratio, and the viewport.

Limits of the method: it measures frames the page produced, not frames the screen showed; mouse events come from outside the page and add small gaps between inputs; the live feed is the recorded fixture, not a network stream.

## 3. How to run it on the reference workstation

Needs Node 22, the repository, and Chrome installed. Run these on the workstation itself, with the display at its normal resolution.

```bash
npm ci
cp apps/c2-web/.env.example apps/c2-web/.env.local
npm run build -w @sar/fixture-gen
mkdir -p apps/c2-web/public/fixtures
npx sar-fixture-gen --count 50 --duration-min 60 --seed s1-12 --start-time "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" --out apps/c2-web/public/fixtures/demo.json
npm run dev -w @sar/c2-web
```

In a second terminal, from `apps/c2-web`:

```bash
node scripts/measure-fps.ts --headed --channel chrome --out ../../docs/performance/results-reference.json
```

Options: `--url` (default `http://127.0.0.1:5173`), `--fixture`, `--duration-s` (default 12; use 10 to match this document), `--warmup-s`, `--viewport` (default `1920x1080`), `--chrome-path`, `--software-gl` (only for machines without a GPU, never for the reference run). Close other windows and heavy programs first. Do not move the mouse during the run. Run it three times and keep the median result per scenario. Then paste the numbers into section 4 and commit the JSON.

## 4. Results on the reference workstation

**Pending.** The cloud environment of the agent has no access to the reference workstation, so this measurement has not been taken. The Product Owner (or a person with access to the workstation) runs section 3 once; the results go in this table.

| Scenario | Avg FPS | 1 % low FPS | Frame p95 (ms) | Main thread (ms/frame) | Verdict |
|---|---|---|---|---|---|
| `live-idle` | | | | | |
| `pan` | | | | | |
| `zoom` | | | | | |
| `rotate-tilt` | | | | | |

Chrome version: ____ · GPU string: ____ · Resolution and scale: ____ · Date: ____

If any scenario is below 30 FPS, add the findings and choose from the proposed fixes in section 6.

## 5. Baseline in a cloud container (not a result for NFR-106)

Run on 2026-11-25 in the agent's Linux container: 4 CPU cores, **no GPU**; Chromium 158 headless with `--software-gl` (SwiftShader draws WebGL on the CPU), viewport 1920×1080, scale 1, 50 participants, 10 s per scenario, one run. The container is far from the reference workstation, so these numbers say nothing about whether NFR-106 is met. They show that the tool works and give a CPU-side view.

| Scenario | Avg FPS | 1 % low FPS | Frame p95 (ms) | Main thread (ms/frame) | Script (ms/frame) |
|---|---|---|---|---|---|
| `live-idle` | 39.6 | 20 | 33.4 | 24.1 | 7.8 |
| `pan` | 5.1 | 2.0 | 416.6 | 195.4 | 17.0 |
| `zoom` | 1.8 | 0.4 | 2199.9 | 567.9 | 25.1 |
| `rotate-tilt` | 3.0 | 0.6 | 899.9 | 328.7 | 29.7 |

How to read it: the low frame rates in the three moving scenarios come mostly from software drawing of the terrain and tiles, which a real GPU does not do on the CPU. What does carry over to other hardware is the script time: **7.8 ms per frame with the camera still, and 17 to 30 ms per frame while the camera moves**. The frame budget at 60 FPS is 16.7 ms and at 30 FPS 33 ms, so the JavaScript cost alone is already a large share of the budget in the moving scenarios. That is an indication to check on the reference workstation, not a finding.

## 6. Proposed fixes if a scenario is below target

These come from reading the render loop in `features/map-rendering/components/deck-layers.tsx`. None is applied by this task, and none is justified until section 4 shows a shortfall.

1. **Terrain height per marker per frame.** While a marker glides, the loop asks the map for the terrain height of every marker on every frame (`queryTerrainElevation`, 50 calls). Cache the height per marker and refresh it only when the map settles (the loop already counts that event) or when the marker moved more than a few meters.
2. **Layers rebuilt on every frame.** While markers glide, the participant layers are created again on every frame, with new data arrays and new accessor functions, so deck.gl re-evaluates their attributes. Keep stable data arrays and pass `updateTriggers` so only the changed attribute is recomputed.
3. **Filtered arrays.** The accuracy-ring and simulated-marker layers filter the 50 markers into new arrays on every frame. Filter once when the descriptor changes, not per frame.
4. **Animation work when nothing moves.** The loop stops when no marker is gliding (`animating` false); confirm this on the reference run, because a loop that never stops would spend the script time of `live-idle` for nothing.
5. **Pixel ratio.** On a high-density display, drawing at a device pixel ratio of 1 to 1.5 during camera motion and at the full ratio when still reduces fill cost, with a small loss of sharpness while moving.
6. **Terrain detail.** Lower the terrain mesh detail or the DEM maximum zoom while the camera moves.

Each proposal is a change inside `map-rendering` and does not touch another module (ADR-0009 §4).
