import type { Clock } from '../../shared/lib/clock';
import { HubFeed } from './hub-feed';
import { MockFeed, type FixtureSource } from './mock-feed';
import type { LiveIncidentFeed } from './types';

/** Which feed to create: recorded fixture playback (`mock`) or live SignalR + OpenAPI snapshots (`live`). */
export type FeedConfig =
  | { kind: 'mock'; fixture: FixtureSource; clock: Clock }
  | {
      kind: 'live';
      incidentId: string;
      apiBaseUrl: string;
      hubUrl: string;
      clock: Clock;
      getAccessToken?: () => string | undefined | Promise<string | undefined>;
      /** Called when the hub closes with `session.revoked` (ICD-002 v0.5 §2.2 rule 4). */
      onSessionRevoked?: () => void;
    };

/**
 * The only place that knows which implementation runs (conventions §3 rule 1). The caller gets a
 * `LiveIncidentFeed` and nothing that reveals the kind.
 */
export function createFeed(config: FeedConfig): LiveIncidentFeed {
  switch (config.kind) {
    case 'mock':
      return new MockFeed(config.fixture, config.clock);
    case 'live':
      return new HubFeed(config);
  }
}
