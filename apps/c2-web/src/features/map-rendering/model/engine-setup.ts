import { getRTLTextPluginStatus, setRTLTextPlugin } from 'maplibre-gl';

let prepared = false;

/**
 * One-time setup of the map engine, before the first map is created: Hebrew and Arabic labels need
 * the RTL text plugin, otherwise their letters render in reverse order (NFR-1001). It ships with the
 * app (`vite.config.ts` serves and emits it), not from a third-party CDN, and loads on the first RTL label.
 */
export function prepareEngine(): void {
  if (prepared) return;
  prepared = true;
  if (getRTLTextPluginStatus() !== 'unavailable') return;
  setRTLTextPlugin(`${import.meta.env.BASE_URL}rtl-text-plugin.js`, true).catch(
    (error: unknown) => {
      // Hebrew labels would render reversed without it: make the failure visible instead of silent.
      console.error('The RTL text plugin of the map failed to load', error);
    },
  );
}
