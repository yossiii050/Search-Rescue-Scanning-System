import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { FeedHealth, LiveIncidentFeed } from '../live-feed';

export type FeedHealthSource = Pick<LiveIncidentFeed, 'getHealth' | 'subscribeHealth'>;

const FeedHealthContext = createContext<FeedHealthSource | undefined>(undefined);

const NOOP_SUBSCRIBE = () => () => undefined;
const NOOP_GET_HEALTH = () => undefined;

/** Exposes feed connection and stream health to the app-shell header (ICD-002 §1.1 rule 6). */
export function FeedHealthProvider({
  feed,
  children,
}: {
  feed?: FeedHealthSource;
  children: ReactNode;
}) {
  return <FeedHealthContext.Provider value={feed}>{children}</FeedHealthContext.Provider>;
}

/** Current feed health snapshot, or `undefined` when no feed health source is provided. */
export function useFeedHealth(): FeedHealth | undefined {
  const source = useContext(FeedHealthContext);
  const subscribe = source?.subscribeHealth
    ? (listener: () => void) => source.subscribeHealth!(listener)
    : NOOP_SUBSCRIBE;
  const getSnapshot = source?.getHealth ? () => source.getHealth!() : NOOP_GET_HEALTH;
  return useSyncExternalStore(subscribe, getSnapshot);
}
