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

export interface AppConfig {
  /**
   * Where live incident data comes from (`mock` by default, or `live` for the SignalR + snapshot feed).
   * The choice is made once, in `main.tsx` (conventions §3 rule 1).
   */
  feed: FeedAppConfig;
  map: MapConfig;
}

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
          // Development only (D5): the token of the development authentication handler (`dev:<principal>`). Replaced by the
          // OIDC login in the identity sprint; never set in a deployment.
          ...(typeof env.VITE_DEV_ACCESS_TOKEN === 'string' && env.VITE_DEV_ACCESS_TOKEN !== ''
            ? { devAccessToken: env.VITE_DEV_ACCESS_TOKEN }
            : {}),
        };

  const glyphsUrl = requiredUrl(env, 'VITE_MAP_GLYPHS');
  if (!glyphsUrl.includes('{fontstack}') || !glyphsUrl.includes('{range}')) {
    throw new Error(
      `VITE_MAP_GLYPHS must contain {fontstack} and {range}, got ${JSON.stringify(glyphsUrl)}`,
    );
  }
  return {
    feed,
    map: {
      vectorTileJsonUrl: requiredUrl(env, 'VITE_MAP_VECTOR_TILEJSON'),
      terrainTileJsonUrl: requiredUrl(env, 'VITE_MAP_TERRAIN_TILEJSON'),
      glyphsUrl,
    },
  };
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
