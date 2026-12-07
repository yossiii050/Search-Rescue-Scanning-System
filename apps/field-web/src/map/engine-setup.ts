import { getRTLTextPluginStatus, setRTLTextPlugin } from 'maplibre-gl';
// The built worker script of @mapbox/mapbox-gl-rtl-text (see vendor/README.md, OQ-101): inlined as
// text and handed to MapLibre as a Blob URL, identical in the dev server and in the build.
import rtlTextPluginSource from './vendor/mapbox-gl-rtl-text.js?raw';

let prepared = false;

/**
 * One-time MapLibre engine setup: registers the RTL text plugin so Hebrew labels are shaped
 * correctly (ADR-0017). Safe to call before every map construction.
 */
export function prepareMapEngine(): void {
  if (prepared) return;
  prepared = true;
  if (getRTLTextPluginStatus() !== 'unavailable') return;
  const url = URL.createObjectURL(new Blob([rtlTextPluginSource], { type: 'text/javascript' }));
  setRTLTextPlugin(url, true).catch((error: unknown) => {
    // Hebrew labels would render reversed without it: make the failure visible instead of silent.
    console.error('The RTL text plugin of the map failed to load', error);
  });
}
