// The field web app's own Vite config (apps/field-web/vite.config.ts) for the live E2E (S8-13), plus a same-origin proxy of
// `/v1` and `/hubs` to the edge gateway. The edge allows only the C2 origin and FIELD_PUBLIC_ORIGIN (Tailscale Serve :8446)
// for CORS; the spec serves the app at http://localhost:5174 (an origin of the Keycloak client `field-web`), so the API and
// the field hub go through this proxy, as they go through Tailscale Serve on the phone. Keycloak itself is reached directly
// (its CORS allows the client's web origins). Started by `sprint8-field-live.spec.mjs` with `--config`; nothing in the app
// changes.
import app from '../../../apps/field-web/vite.config.ts';

const edge = process.env.SAR_FIELD_PROXY_TARGET;
if (!edge) throw new Error('SAR_FIELD_PROXY_TARGET (the edge gateway origin) is required.');

const route = { target: edge, changeOrigin: true, secure: true, ws: true };

export default {
  ...app,
  server: {
    ...app.server,
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: { '/v1': route, '/hubs': route },
  },
};
