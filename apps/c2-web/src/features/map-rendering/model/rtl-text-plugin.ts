import { getRTLTextPluginStatus, setRTLTextPlugin } from 'maplibre-gl';
import rtlPluginUrl from 'rtl-text-plugin?url';

/**
 * Hebrew and Arabic labels need the RTL text plugin, otherwise their letters render in reverse order
 * (NFR-1001). It ships with the app, not from a third-party CDN, and loads lazily on the first RTL label.
 */
export function ensureRtlTextPlugin(): void {
  if (getRTLTextPluginStatus() === 'unavailable') {
    void setRTLTextPlugin(rtlPluginUrl, true);
  }
}
