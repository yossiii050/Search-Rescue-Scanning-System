import type { AnyLiveMessage, MockFixture } from '@sar/contracts';
import type { Clock } from '../../shared/lib/clock';
import type {
  FeedInfo,
  LiveIncidentFeed,
  MessageHandler,
  StreamName,
  StreamSnapshot,
  Unsubscribe,
} from './types';

/** Where the fixture comes from: already parsed, or a URL to fetch once. */
export type FixtureSource = MockFixture | string;

/**
 * Plays a recorded fixture (ICD-002 section 6). Time comes only from the injected clock: message `i`
 * is delivered `offsetMs` after `subscribe`, in fixture order, so a given fixture and clock always
 * produce the same sequence. Nothing is delivered before `subscribe`.
 *
 * Snapshots are the fixture snapshots. Because a real server would include everything produced so
 * far in a later snapshot, `loadSnapshot` also re-delivers the messages of that stream that were
 * already played; the consumer drops those at or below `asOfSeq` and applies the rest in order.
 */
export class MockFeed implements LiveIncidentFeed {
  private fixturePromise: Promise<MockFixture> | undefined;
  private readonly handlers = new Set<MessageHandler>();
  private readonly played: AnyLiveMessage[] = [];
  private cancelPlayback: (() => void) | undefined;
  private playing = false;

  constructor(
    private readonly source: FixtureSource,
    private readonly clock: Clock,
  ) {}

  describe(): Promise<FeedInfo> {
    return this.fixture().then((fixture) => {
      const streams: StreamName[] = ['telemetry', 'operations'];
      if (fixture.snapshots.coverage) streams.push('coverage');
      return { incidentId: fixture.incidentId, streams };
    });
  }

  subscribe(handler: MessageHandler): Unsubscribe {
    this.handlers.add(handler);
    if (!this.playing) {
      this.playing = true;
      void this.fixture().then(
        (fixture) => {
          if (this.playing) this.play(fixture);
        },
        () => {
          // The consumer sees the same failure when it loads a snapshot.
          this.playing = false;
        },
      );
    }
    return () => {
      this.handlers.delete(handler);
      if (this.handlers.size === 0) this.stop();
    };
  }

  async loadSnapshot(stream: StreamName): Promise<StreamSnapshot> {
    const fixture = await this.fixture();
    const result = this.snapshotOf(fixture, stream);
    for (const message of this.played) {
      if (message.stream === stream) this.deliver(message);
    }
    return result;
  }

  private snapshotOf(fixture: MockFixture, stream: StreamName): StreamSnapshot {
    switch (stream) {
      case 'telemetry':
        return { stream, snapshot: fixture.snapshots.telemetry };
      case 'operations':
        return { stream, snapshot: fixture.snapshots.operations };
      case 'coverage': {
        const snapshot = fixture.snapshots.coverage;
        if (!snapshot) throw new Error('The fixture has no coverage snapshot');
        return { stream, snapshot };
      }
    }
  }

  private fixture(): Promise<MockFixture> {
    this.fixturePromise ??=
      typeof this.source === 'string' ? loadFixture(this.source) : Promise.resolve(this.source);
    return this.fixturePromise;
  }

  /** One timer at a time: the next message is scheduled when the previous one has been delivered. */
  private play(fixture: MockFixture): void {
    const start = this.clock.now();
    let index = 0;
    const scheduleNext = () => {
      const entry = fixture.messages[index];
      if (!entry) return;
      const delay = Math.max(0, start + entry.offsetMs - this.clock.now());
      this.cancelPlayback = this.clock.setTimeout(() => {
        this.played.push(entry.message);
        this.deliver(entry.message);
        index += 1;
        scheduleNext();
      }, delay);
    };
    scheduleNext();
  }

  private stop(): void {
    this.playing = false;
    this.played.length = 0; // a later subscribe plays the fixture again from its start
    this.cancelPlayback?.();
    this.cancelPlayback = undefined;
  }

  private deliver(message: AnyLiveMessage): void {
    for (const handler of [...this.handlers]) handler(message);
  }
}

async function loadFixture(url: string): Promise<MockFixture> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cannot load the mock fixture ${url}: HTTP ${response.status}`);
  const data: unknown = await response.json();
  return parseFixture(data, url);
}

/**
 * A light shape check for a fetched fixture. Full validation against the contracts is done by
 * `sar-validate-fixture` in CI (conventions §3 rule 4); the browser bundle does not carry the validator.
 */
export function parseFixture(data: unknown, label = 'fixture'): MockFixture {
  const fixture = data as Partial<MockFixture> | null;
  if (
    !fixture ||
    fixture.fixtureVersion !== '1' ||
    typeof fixture.incidentId !== 'string' ||
    !fixture.snapshots?.telemetry ||
    !fixture.snapshots.operations ||
    !Array.isArray(fixture.messages)
  ) {
    throw new Error(`The mock fixture ${label} is not a MockFixture of version "1"`);
  }
  return fixture as MockFixture;
}
