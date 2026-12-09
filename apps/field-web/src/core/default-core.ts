import type { FetchLike } from '@sar/api-client';
import { createClockSkewMonitor } from './clock-skew';
import { demoFixture, replayTracks } from './fixture/demo-fixture';
import { createHttpCore } from './http-core';
import { BrowserGeolocationProvider } from './location/browser-geolocation-provider';
import { ReplayLocationProvider } from './location/replay-location-provider';
import { createLoopbackCore } from './loopback-core';
import { browserGeolocation, createBrowserDevice } from './platform/browser-device';
import { systemClock } from './platform/clock';
import { createMemoryDevice } from './platform/device';
import { createOidcSessionClient } from './platform/oidc-client';
import { pageOrigin } from './platform/page-origin';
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

/**
 * The edge gateway (`VITE_FIELD_API_BASE_URL`), one value for the API, the field hub and `/v1/me`. Unset: the page's
 * own origin on `http` (the app served behind the edge gateway, OQ-147), `http://localhost:5000` on the loopback
 * (only `/v1/me` goes there).
 */
function apiBaseUrl(gateway: GatewayKind): string {
  return env('VITE_FIELD_API_BASE_URL', gateway === 'http' ? '' : 'http://localhost:5000');
}

/** Keycloak (`VITE_FIELD_OIDC_AUTHORITY`, default through the edge gateway; `VITE_FIELD_OIDC_CLIENT_ID`). */
function keycloakSession(baseUrl: string, fetch: FetchLike): OidcSessionProvider {
  const edge = (baseUrl || pageOrigin()).replace(/\/+$/, '');
  return new OidcSessionProvider({
    client: createOidcSessionClient({
      authority: env('VITE_FIELD_OIDC_AUTHORITY', `${edge}/auth/realms/sar`),
      clientId: env('VITE_FIELD_OIDC_CLIENT_ID', 'field-web'),
    }),
    apiBaseUrl: baseUrl,
    fetch,
  });
}

/** The fixture track replayed in real time: the `replay` location source on `http` (desk demos, live e2e). */
function replayLocation(): ReplayLocationProvider {
  const track = replayTracks[demoFixture().track];
  if (!track) throw new Error(`unknown replay track ${demoFixture().track}`);
  return new ReplayLocationProvider(track, systemClock);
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
  const baseUrl = apiBaseUrl(gateway);
  // Server times against the device clock (S9-07, OQ-158): the `Date` header of every answer it can read (`/v1/me`,
  // downlink; same origin only) here, `serverTime` of uploads and hub subscriptions in the gateway and the hub.
  const clockSkew = createClockSkewMonitor(systemClock);
  const fetch = clockSkew.wrapFetch((input, init) => globalThis.fetch(input, init));
  const session = auth === 'keycloak' ? keycloakSession(baseUrl, fetch) : undefined;
  const common = {
    clockSkew,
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
      : gateway === 'http'
        ? { location: replayLocation() }
        : {}),
    ...(session ? { session } : {}),
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
  };
  if (gateway === 'http')
    return createHttpCore({
      ...common,
      baseUrl,
      fetch,
      getAccessToken: () => (session ? session.getAccessToken() : Promise.resolve(null)),
    });
  return createLoopbackCore(common);
}

export const core: FieldCore = createDefaultCore();
