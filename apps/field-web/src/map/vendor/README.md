# Vendored: `mapbox-gl-rtl-text.js`

`mapbox-gl-rtl-text.js` is the built worker script of
[`@mapbox/mapbox-gl-rtl-text`](https://github.com/mapbox/mapbox-gl-rtl-text) 0.3.0
(BSD-2-Clause, © Mapbox). MapLibre loads it in its worker so Hebrew map labels render in the
right order.

It is vendored (copied from the package's `dist/`) instead of installed because the package
`exports` map hides `dist/`, and serving it under a fixed URL needs a Vite plugin like the one
`apps/c2-web` uses in `vite.config.ts` — a root config file frozen during Sprint 8 (OQ-101).
`engine-setup.ts` imports it with `?raw` and hands MapLibre a Blob URL, which behaves the same
in the dev server and in the build. Do not edit the file; replace it from the package when
upgrading.
