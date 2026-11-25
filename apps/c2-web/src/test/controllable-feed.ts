import type { AnyLiveMessage } from '@sar/contracts';
import type {
  FeedInfo,
  LiveIncidentFeed,
  MessageHandler,
  StreamName,
  StreamSnapshot,
} from '../features/live-feed';

interface PendingLoad {
  stream: StreamName;
  resolve: (snapshot: StreamSnapshot) => void;
  reject: (error: Error) => void;
}

export interface ControllableFeed extends LiveIncidentFeed {
  /** Streams of every snapshot load that was requested, in order. */
  readonly loadLog: StreamName[];
  /** Loads that were requested and not answered yet. */
  readonly pending: PendingLoad[];
  /** Deliver a live message to the subscriber, now. */
  emit(message: AnyLiveMessage): void;
  /** Number of active subscriptions. */
  subscribers(): number;
}

/**
 * A feed driven by the test: snapshot loads are answered by `respond` at once (a promise), or stay
 * pending when it returns `undefined`, so a test controls what arrives while a snapshot loads.
 */
export function createControllableFeed(options: {
  info: FeedInfo | Error;
  respond?: (stream: StreamName, attempt: number) => StreamSnapshot | Error | undefined;
}): ControllableFeed {
  const handlers = new Set<MessageHandler>();
  const attempts = new Map<StreamName, number>();
  const loadLog: StreamName[] = [];
  const pending: PendingLoad[] = [];
  return {
    loadLog,
    pending,
    describe: () =>
      options.info instanceof Error ? Promise.reject(options.info) : Promise.resolve(options.info),
    subscribe(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    loadSnapshot(stream) {
      loadLog.push(stream);
      const attempt = (attempts.get(stream) ?? 0) + 1;
      attempts.set(stream, attempt);
      const answer = options.respond?.(stream, attempt);
      if (answer instanceof Error) return Promise.reject(answer);
      if (answer) return Promise.resolve(answer);
      return new Promise<StreamSnapshot>((resolve, reject) => {
        pending.push({ stream, resolve, reject });
      });
    },
    emit(message) {
      for (const handler of [...handlers]) handler(message);
    },
    subscribers: () => handlers.size,
  };
}

/** Let promise callbacks run (the store reacts to snapshot results asynchronously). */
export async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}
