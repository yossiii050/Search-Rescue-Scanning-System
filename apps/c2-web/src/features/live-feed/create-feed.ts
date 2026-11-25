import type { Clock } from '../../shared/lib/clock';
import { MockFeed, type FixtureSource } from './mock-feed';
import type { LiveIncidentFeed } from './types';

/** Which feed to create. Only the recorded feed exists in Sprint 1; the SignalR feed comes in Sprint 2. */
export type FeedConfig = { kind: 'mock'; fixture: FixtureSource; clock: Clock };

/**
 * The only place that knows which implementation runs (conventions §3 rule 1). The caller gets a
 * `LiveIncidentFeed` and nothing that reveals the kind.
 */
export function createFeed(config: FeedConfig): LiveIncidentFeed {
  switch (config.kind) {
    case 'mock':
      return new MockFeed(config.fixture, config.clock);
  }
}
