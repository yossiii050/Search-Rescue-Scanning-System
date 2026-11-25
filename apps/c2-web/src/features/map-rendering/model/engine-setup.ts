import { getRTLTextPluginStatus, setRTLTextPlugin, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import rtlPluginUrl from 'rtl-text-plugin?url';

let prepared = false;

/**
 * One-time setup of the map engine, before the first map is created:
 * - The engine's worker is bundled by us and given by URL, so it loads the same way in the dev
 *   server and in the production build (the default location breaks when dependencies are pre-bundled).
 * - Hebrew and Arabic labels need the RTL text plugin, otherwise their letters render in reverse
 *   order (NFR-1001). It ships with the app, not from a third-party CDN, and loads on the first RTL label.
 */
export function prepareEngine(): void {
  if (prepared) return;
  prepared = true;
  setWorkerUrl(workerUrl);
  if (getRTLTextPluginStatus() === 'unavailable') {
    setRTLTextPlugin(rtlPluginUrl, true).catch((error: unknown) => {
      // Hebrew labels would render reversed without it: make the failure visible instead of silent.
      console.error('The RTL text plugin of the map failed to load', error);
    });
  }
}
