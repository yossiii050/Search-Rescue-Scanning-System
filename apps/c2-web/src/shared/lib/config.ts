/** Runtime configuration from `VITE_` variables (public values, never secrets). */

/** Where the map gets its data (ADR-0009, DD-1). URLs are configuration, never literals in components. */
export interface MapConfig {
  /** TileJSON of the vector base map (OpenMapTiles schema). */
  vectorTileJsonUrl: string;
  /** TileJSON of the terrain DEM tiles (raster-dem, Terrarium encoding). */
  terrainTileJsonUrl: string;
  /** Glyph (font) URL template with `{fontstack}` and `{range}`. */
  glyphsUrl: string;
}

type FeedAppConfig =
  | { kind: 'mock'; fixtureUrl: string }
  | {
      kind: 'live';
      apiBaseUrl: string;
      hubUrl: string;
      incidentId?: string;
      devAccessToken?: string;
    };

type AuthAppConfig =
  | { kind: 'disabled' }
  | {
      kind: 'oidc';
      authority: string;
      clientId: string;
      redirectUri: string;
      postLogoutRedirectUri: string;
      idleTimeoutMs: number;
      pollIntervalMs: number;
    };

export interface AppConfig {
  /**
   * Where live incident data comes from (`mock` by default, or `live` for the SignalR + snapshot feed).
   * The choice is made once, in `main.tsx` (conventions §3 rule 1).
   */
  feed: FeedAppConfig;
  auth: AuthAppConfig;
  map: MapConfig;
}

const DEFAULT_IDLE_TIMEOUT_MS = 8 * 60 * 60 * 1000; // 8 h (NFR-603 AC 1)
const DEFAULT_POLL_INTERVAL_MS = 5000; // 5 s (S4-13 AC 3, NFR-104)

type Env = Record<string, string | boolean | undefined>;

export function readConfig(env: Env = import.meta.env): AppConfig {
  const rawKind = env.VITE_FEED;
  const kind = rawKind === undefined || rawKind === '' ? 'mock' : rawKind;
  if (kind !== 'mock' && kind !== 'live') {
    throw new Error(
      `VITE_FEED must be "mock" or "live" (default "mock", see .env.example), got ${JSON.stringify(rawKind)}`,
    );
  }

  const feed: FeedAppConfig =
    kind === 'mock'
      ? { kind: 'mock', fixtureUrl: readMockFixtureUrl(env) }
      : {
          kind: 'live',
          apiBaseUrl: requiredUrl(env, 'VITE_API_BASE_URL'),
          hubUrl: requiredUrl(env, 'VITE_HUB_URL'),
          ...(typeof env.VITE_INCIDENT_ID === 'string' && env.VITE_INCIDENT_ID !== ''
            ? { incidentId: env.VITE_INCIDENT_ID }
            : {}),
          // Development only (D5): the token of the development authentication handler (`dev:<principal>`).
          ...(typeof env.VITE_DEV_ACCESS_TOKEN === 'string' && env.VITE_DEV_ACCESS_TOKEN !== ''
            ? { devAccessToken: env.VITE_DEV_ACCESS_TOKEN }
            : {}),
        };

  const auth = readAuthConfig(env, feed);

  const glyphsUrl = requiredUrl(env, 'VITE_MAP_GLYPHS');
  if (!glyphsUrl.includes('{fontstack}') || !glyphsUrl.includes('{range}')) {
    throw new Error(
      `VITE_MAP_GLYPHS must contain {fontstack} and {range}, got ${JSON.stringify(glyphsUrl)}`,
    );
  }
  return {
    feed,
    auth,
    map: {
      vectorTileJsonUrl: requiredUrl(env, 'VITE_MAP_VECTOR_TILEJSON'),
      terrainTileJsonUrl: requiredUrl(env, 'VITE_MAP_TERRAIN_TILEJSON'),
      glyphsUrl,
    },
  };
}

function readAuthConfig(env: Env, feed: FeedAppConfig): AuthAppConfig {
  const authority =
    typeof env.VITE_OIDC_AUTHORITY === 'string' ? env.VITE_OIDC_AUTHORITY.trim() : '';
  if (feed.kind !== 'live' || authority === '') {
    return { kind: 'disabled' };
  }
  const clientId =
    typeof env.VITE_OIDC_CLIENT_ID === 'string' && env.VITE_OIDC_CLIENT_ID.trim() !== ''
      ? env.VITE_OIDC_CLIENT_ID.trim()
      : 'c2-web';
  const origin =
    typeof globalThis.location?.origin === 'string' && globalThis.location.origin !== ''
      ? globalThis.location.origin
      : 'http://localhost:5173';
  const redirectUri =
    typeof env.VITE_OIDC_REDIRECT_URI === 'string' && env.VITE_OIDC_REDIRECT_URI.trim() !== ''
      ? env.VITE_OIDC_REDIRECT_URI.trim()
      : `${origin}/auth/callback`;
  const postLogoutRedirectUri =
    typeof env.VITE_OIDC_POST_LOGOUT_URI === 'string' && env.VITE_OIDC_POST_LOGOUT_URI.trim() !== ''
      ? env.VITE_OIDC_POST_LOGOUT_URI.trim()
      : `${origin}/`;
  const idleTimeoutMs = positiveNumberOr(env.VITE_AUTH_IDLE_TIMEOUT_MS, DEFAULT_IDLE_TIMEOUT_MS);
  const pollIntervalMs = positiveNumberOr(env.VITE_AUTH_POLL_INTERVAL_MS, DEFAULT_POLL_INTERVAL_MS);
  return {
    kind: 'oidc',
    authority,
    clientId,
    redirectUri,
    postLogoutRedirectUri,
    idleTimeoutMs,
    pollIntervalMs,
  };
}

function positiveNumberOr(raw: string | boolean | undefined, fallback: number): number {
  if (typeof raw !== 'string' || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function readMockFixtureUrl(env: Env): string {
  const fixtureUrl = env.VITE_MOCK_FIXTURE_URL;
  if (typeof fixtureUrl !== 'string' || fixtureUrl === '') {
    throw new Error(
      `VITE_MOCK_FIXTURE_URL must be the URL of a mock fixture (see .env.example), got ${JSON.stringify(fixtureUrl)}`,
    );
  }
  return fixtureUrl;
}

function requiredUrl(env: Env, name: string): string {
  const value = env[name];
  if (typeof value !== 'string' || value === '') {
    throw new Error(`${name} must be set (see .env.example), got ${JSON.stringify(value)}`);
  }
  return value;
}
