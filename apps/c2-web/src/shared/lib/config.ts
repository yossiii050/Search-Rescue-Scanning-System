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

export interface AppConfig {
  /**
   * Where live incident data comes from. Only the recorded feed exists until Sprint 2 (the real one).
   * The kind is the only thing `main.tsx` needs to create the feed (conventions §3 rule 1).
   */
  feed: { kind: 'mock'; fixtureUrl: string };
  map: MapConfig;
}

type Env = Record<string, string | boolean | undefined>;

export function readConfig(env: Env = import.meta.env): AppConfig {
  const kind = env.VITE_FEED;
  if (kind !== 'mock') {
    throw new Error(
      `VITE_FEED must be "mock" (the real feed arrives in Sprint 2, see .env.example), got ${JSON.stringify(kind)}`,
    );
  }
  const fixtureUrl = env.VITE_MOCK_FIXTURE_URL;
  if (typeof fixtureUrl !== 'string' || fixtureUrl === '') {
    throw new Error(
      `VITE_MOCK_FIXTURE_URL must be the URL of a mock fixture (see .env.example), got ${JSON.stringify(fixtureUrl)}`,
    );
  }
  const glyphsUrl = requiredUrl(env, 'VITE_MAP_GLYPHS');
  if (!glyphsUrl.includes('{fontstack}') || !glyphsUrl.includes('{range}')) {
    throw new Error(
      `VITE_MAP_GLYPHS must contain {fontstack} and {range}, got ${JSON.stringify(glyphsUrl)}`,
    );
  }
  return {
    feed: { kind, fixtureUrl },
    map: {
      vectorTileJsonUrl: requiredUrl(env, 'VITE_MAP_VECTOR_TILEJSON'),
      terrainTileJsonUrl: requiredUrl(env, 'VITE_MAP_TERRAIN_TILEJSON'),
      glyphsUrl,
    },
  };
}

function requiredUrl(env: Env, name: string): string {
  const value = env[name];
  if (typeof value !== 'string' || value === '') {
    throw new Error(`${name} must be set (see .env.example), got ${JSON.stringify(value)}`);
  }
  return value;
}
