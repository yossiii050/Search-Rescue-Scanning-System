/** Runtime configuration from `VITE_` variables (public values, never secrets). */

export interface AppConfig {
  /**
   * Where live incident data comes from. Only the recorded feed exists until Sprint 2 (the real one).
   * The kind is the only thing `main.tsx` needs to create the feed (conventions §3 rule 1).
   */
  feed: { kind: 'mock'; fixtureUrl: string };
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
  return { feed: { kind, fixtureUrl } };
}
