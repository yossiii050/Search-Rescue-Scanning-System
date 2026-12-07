import { createHttpCore } from './http-core';
import { BrowserGeolocationProvider } from './location/browser-geolocation-provider';
import { createLoopbackCore } from './loopback-core';
import { browserGeolocation, createBrowserDevice } from './platform/browser-device';
import { systemClock } from './platform/clock';
import { createMemoryDevice } from './platform/device';
import { createOidcSessionClient } from './platform/oidc-client';
import { browserOnlineSignal, browserVisibilitySignal } from './platform/signals';
import { OidcSessionProvider } from './session/oidc-session-provider';
import type { FieldCore } from './types';

/** The gateways the app can run on: the loopback server model, or the backend through `HttpFieldGateway`. */
const AVAILABLE_GATEWAYS = ['loopback', 'http'] as const;
type GatewayKind = (typeof AVAILABLE_GATEWAYS)[number];

/**
 * The gateway named by `VITE_FIELD_GATEWAY`: unset or empty means `loopback`. Any other value (a typo) throws, so a
 * build never runs on another gateway than the one asked for.
 */
export function selectGateway(value: string | undefined): GatewayKind {
  const name = value?.trim() || 'loopback';
  if ((AVAILABLE_GATEWAYS as readonly string[]).includes(name)) return name as GatewayKind;
  throw new Error(
    `VITE_FIELD_GATEWAY=${name} is not available: use ${AVAILABLE_GATEWAYS.join(', ')}`,
  );
}

const LOCATION_SOURCES = ['replay', 'gnss'] as const;
type LocationSource = (typeof LOCATION_SOURCES)[number];

/**
 * The location source named by `VITE_FIELD_LOCATION`: unset or empty means `replay` (the fixture track, desk demos
 * and e2e); `gnss` is the phone's GNSS through the browser (field use, the iPhone check). Anything else throws.
 */
export function selectLocationSource(value: string | undefined): LocationSource {
  const name = value?.trim() || 'replay';
  if ((LOCATION_SOURCES as readonly string[]).includes(name)) return name as LocationSource;
  throw new Error(
    `VITE_FIELD_LOCATION=${name} is not available: use ${LOCATION_SOURCES.join(', ')}`,
  );
}

const AUTH_KINDS = ['fixture', 'keycloak'] as const;
type AuthKind = (typeof AUTH_KINDS)[number];

/**
 * The sign-in named by `VITE_FIELD_AUTH`: unset or empty means `fixture` (the fixture user, no Keycloak: milestone
 * M1, e2e); `keycloak` signs in with Keycloak and reads `/v1/me` (S8-06). Anything else throws.
 */
export function selectAuth(value: string | undefined): AuthKind {
  const name = value?.trim() || 'fixture';
  if ((AUTH_KINDS as readonly string[]).includes(name)) return name as AuthKind;
  throw new Error(`VITE_FIELD_AUTH=${name} is not available: use ${AUTH_KINDS.join(', ')}`);
}

function env(name: string, fallback: string): string {
  const value = import.meta.env[name] as string | undefined;
  return value?.trim() || fallback;
}

/** Keycloak (`VITE_FIELD_OIDC_AUTHORITY`, `VITE_FIELD_OIDC_CLIENT_ID`) and the edge gateway (`VITE_FIELD_API_BASE_URL`). */
function keycloakSession(): OidcSessionProvider {
  return new OidcSessionProvider({
    client: createOidcSessionClient({
      authority: env('VITE_FIELD_OIDC_AUTHORITY', 'http://localhost:5000/auth/realms/sar'),
      clientId: env('VITE_FIELD_OIDC_CLIENT_ID', 'field-web'),
    }),
    apiBaseUrl: env('VITE_FIELD_API_BASE_URL', 'http://localhost:5000'),
  });
}
/**
 * The app's core, on the gateway that `VITE_FIELD_GATEWAY` selects, with the browser's device adapters (readiness),
 * the location source that `VITE_FIELD_LOCATION` selects and the sign-in that `VITE_FIELD_AUTH` selects. `http` talks
 * to the edge gateway at `VITE_FIELD_API_BASE_URL` (default: the page's own origin, OQ-147) with the access token of
 * the Keycloak session; with the fixture sign-in it has no token and the server answers `401`.
 */
function createDefaultCore(): FieldCore {
  const gateway = selectGateway(import.meta.env['VITE_FIELD_GATEWAY'] as string | undefined);
  const source = selectLocationSource(import.meta.env['VITE_FIELD_LOCATION'] as string | undefined);
  const auth = selectAuth(import.meta.env['VITE_FIELD_AUTH'] as string | undefined);
  const visibility = browserVisibilitySignal();
  // jsdom (the app's component tests) has none of these browser APIs: the in-memory device stands in.
  const browserDevice = import.meta.env.MODE === 'test' ? null : createBrowserDevice();
  const device = browserDevice ?? createMemoryDevice();
  const session = auth === 'keycloak' ? keycloakSession() : undefined;
  const common = {
    online: browserOnlineSignal(),
    visibility,
    device,
    ...(source === 'gnss'
      ? {
          location: new BrowserGeolocationProvider({
            geolocation: browserGeolocation(),
            clock: systemClock,
            visibility,
            ...(browserDevice ? { wakeLock: browserDevice.wakeLock } : {}),
          }),
        }
      : {}),
    ...(session ? { session } : {}),
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
  };
  if (gateway === 'http')
    return createHttpCore({
      ...common,
      baseUrl: (import.meta.env['VITE_FIELD_API_BASE_URL'] as string | undefined)?.trim() ?? '',
      getAccessToken: () => (session ? session.getAccessToken() : Promise.resolve(null)),
    });
  return createLoopbackCore(common);
}

export const core: FieldCore = createDefaultCore();
