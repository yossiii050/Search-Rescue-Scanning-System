# ADR-0009: 3D Map Engine: MapLibre GL JS + deck.gl

| Field   | Value                                                                                                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Status  | **Accepted**                                                                                                                                                                   |
| Date    | 2026-11-25                                                                                                                                                                     |
| Decider | Yossi (Product Owner)                                                                                                                                                          |
| Related | ADR-0008; vision C-1, C-2, G-5, A-4, R-4, CON-2, §9.3; research conclusions (3D is functional); FR-701–703, FR-707, FR-711, FR-610, FR-614; NFR-105, NFR-106, NFR-107, NFR-904 |

## Context

- Interactive 3D map with terrain; pan, zoom, rotate, tilt; dark operational style (FR-701).
- At least 30 FPS, target 60, with all MVP layers at MVP capacity (NFR-106). A Critical alert appears within 1 s, even while the map animates (NFR-107).
- Live-updating coverage polygons and smoothly animated participants (FR-702, FR-703, NFR-105).
- Free satellite imagery is low resolution (~10 m), so the visual identity is built on stylized dark maps and terrain (R-4).
- Zero budget (CON-2). Free terrain sources verified: Copernicus GLO-30, Mapterhorn (A-4).
- 3D is functional: wadis, cliffs, and slopes matter for decisions (research).
- Future: true altitude from dedicated hardware, drones, timeline replay (vision §9.3).

## Options

| Option                      | Pros                                                                                                                                                                                                                                          | Cons                                                                                                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. CesiumJS                 | True 3D globe with geodetic accuracy; strong for altitude, drones, and time-dynamic replay; Apache 2.0                                                                                                                                        | The cinematic dark style takes more work; free terrain requires Cesium ion Community (non-commercial) or self-prepared quantized-mesh; lower performance for frequently updated ground-clamped polygons; heavy bundle |
| B. MapLibre GL JS + deck.gl | Styled dark vector maps are MapLibre's strength (R-4); free terrain from raster DEM tiles (Mapterhorn); globe and tilt; deck.gl renders many tracks, polygons, and animated icons on the GPU, including trail effects; open source (BSD, MIT) | 2.5D: terrain and pitch, not a full 3D globe. True-altitude tracks are drawn as deck.gl layers. Two libraries to learn                                                                                                |
| C. MapLibre GL JS only      | Simple; one dependency                                                                                                                                                                                                                        | Performance and effects limited for live coverage polygons and many animated points, which weakens G-5                                                                                                                |

## Decision

**Option B: MapLibre GL JS for the base map and terrain, deck.gl for operational data layers.**

The Product Owner also considered CesiumJS. Option B was chosen because it makes early development simpler, with an explicit path to change engines later (see the module boundary below).

1. **Base map:** vector tiles with a custom dark style, from a free or self-hosted source (for example PMTiles of Israel). Self-hosted tiles also prepare for offline operation (P3). The exact tile and terrain sources are chosen in a Sprint 1 knowledge task and recorded in `architecture.md`.
2. **Terrain:** raster DEM tiles (for example Mapterhorn or tiles derived from Copernicus GLO-30), with hillshading for relief.
3. **Data layers:** participants, tracks, coverage, tasks, reference points, the search area, and search-area gaps are deck.gl layers. Labels and the estimate indication (FR-610) follow NFR-904.
4. **Module boundary (engine swap path):**
   - Only the `map-rendering` module imports MapLibre or deck.gl.
   - The rest of the C2 works with engine-neutral view models: layer descriptors with GeoJSON data, selection, camera targets, and drawing tools.
   - Replacing the engine (for example with CesiumJS, if full 3D is required for drones, altitude-based hardware, or tunnels) means replacing `map-rendering` only, through a new ADR that supersedes this one.
5. **Alert precedence (NFR-107):** Critical alerts render in the DOM layer above the map canvas and never wait for map rendering.

## Consequences

- Knowledge prerequisites: MapLibre style specification, vector and raster DEM tiles, deck.gl layers and performance.
- Sprint 1 includes a performance check of NFR-106 with simulated participants and coverage polygons.
- Hosting tiles (if self-hosted) adds a static tile container or file storage to the local environment.
- Revisit triggers for this ADR: a requirement for true 3D below or above terrain (drones, buildings, tunnels), or NFR-106 failing at growth capacity in a way deck.gl cannot fix.
