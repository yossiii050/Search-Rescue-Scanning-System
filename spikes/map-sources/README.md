# S1-01 Map Sources Spike (Throwaway)

> **Throwaway spike (`spikes/README.md`):** Not built by product CI. Code here is never reused in `apps/c2-web`. The real C2 map is implemented in S1-07 inside `apps/c2-web/src/features/map-rendering`.

## Purpose

Demonstrates the proposed Sprint 1 map stack from [`docs/research/map-sources.md`](../../docs/research/map-sources.md) (DD-1, pending Product Owner approval):

- **Vector base map:** OpenFreeMap (`https://tiles.openfreemap.org/styles/dark`, OSM / OpenMapTiles schema) tuned to a dark operational slate palette with Hebrew/RTL text shaping (`@mapbox/mapbox-gl-rtl-text`).
- **3D terrain & hillshade:** Mapterhorn (`https://tiles.mapterhorn.com/tilejson.json`, 512 px WebP Terrarium tiles: Copernicus GLO-30 at z0–z12 + ASTER-derived `isr10` at z13 over Israel).
- **Engine:** MapLibre GL JS 5.5.0 (no API keys, no secrets, zero budget).

## How to Run

Serve this directory over HTTP from the repository root (a static server is required so the browser loads the page over `http://localhost` instead of `file://`):

```bash
python3 -m http.server 4173 --directory spikes/map-sources
```

Or with Node.js:

```bash
npx --yes serve spikes/map-sources -l 4173
```

Then open `http://localhost:4173/` in Chrome or Firefox.

### Controls

- **Drag / Right-drag / Scroll** (or keyboard arrows, `+`/`-`, `Shift` + arrows): pan, zoom, rotate, and tilt.
- **Camera Presets:** Judean Desert (default, looking up the Dead Sea / Ein Gedi escarpment), Makhtesh Ramon, Jerusalem Hills, and Mt. Hermon.
- **Terrain exaggeration & Hillshade sliders:** inspect true `1.0x` scale vs exaggerated relief and hillshade contrast.

## Screenshot

Captured at `1280x800` with `deviceScaleFactor: 2` (`2560x1600` px, Playwright + headless Chromium, default Judean Desert / Ein Gedi tilted view):

![OpenFreeMap dark vector base map with Mapterhorn 3D terrain and hillshading over the Judean Desert](screenshot.png)
