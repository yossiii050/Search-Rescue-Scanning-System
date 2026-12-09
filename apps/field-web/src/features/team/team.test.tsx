import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCore,
  createLoopbackCore,
  createMemoryDevice,
  createMemoryStorage,
  createSettableSignal,
  demoFixture,
  LoopbackFieldGateway,
  systemClock,
  teamLeaderFixture,
  type FieldCore,
  type FieldGateway,
  type KeyValueStorage,
  type ParticipationSnapshot,
  type ReadableStore,
  type TeamAlertCopy,
  type TeamAlertsSnapshot,
} from '../../core';
import { renderApp } from '../../test/render-app';
import { needsAttentionCopies } from './shared';

// jsdom has no WebGL: render the field screen around a lightweight map stub.
vi.mock('../../map', () => ({ FieldMap: () => <div role="presentation" /> }));

const FIXED_NOW = Date.parse('2026-12-09T09:00:00.000Z');
const EXERCISE_ID = teamLeaderFixture().incidents[0]!.incident.incidentId;

const disposables: { dispose(): void }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW });
});

afterEach(() => {
  for (const item of disposables.splice(0)) item.dispose();
  vi.useRealTimers();
});

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function track<T extends { dispose(): void }>(item: T): T {
  disposables.push(item);
  return item;
}

/** Creates a loopback core on the given fixture and joins the Exercise incident. */
async function createJoinedCore(
  options: {
    fixture?: ReturnType<typeof teamLeaderFixture>;
    storage?: KeyValueStorage;
    advanceAfterJoinMs?: number;
    enableLocation?: boolean;
  } = {},
): Promise<{ core: FieldCore; storage: KeyValueStorage }> {
  const storage = options.storage ?? createMemoryStorage();
  const core = track(
    createLoopbackCore({
      fixture: options.fixture ?? teamLeaderFixture(),
      clock: systemClock,
      storage,
      device: createMemoryDevice(),
      fixIntervalMs: 100,
    }),
  );
  await core.ready;
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(EXERCISE_ID);
  core.acceptDataNotice();
  if (options.enableLocation !== false) {
    await core.enableLocation();
    await advance(250);
  }
  core.acknowledgeKeepOpen();
  expect((await core.join()).ok).toBe(true);
  if (options.advanceAfterJoinMs) {
    await advance(options.advanceAfterJoinMs);
  }
  return { core, storage };
}

/** Wraps a store snapshot transform with referential stability for React `useSyncExternalStore`. */
function mapStore<T>(source: ReadableStore<T>, map: (snap: T) => T): ReadableStore<T> {
  let lastIn: T | null = null;
  let lastOut: T | null = null;
  return {
    getSnapshot() {
      const next = source.getSnapshot();
      if (next === lastIn && lastOut !== null) return lastOut;
      lastIn = next;
      lastOut = map(next);
      return lastOut;
    },
    subscribe: (listener) => source.subscribe(listener),
  };
}

function withParticipationTransform(
  core: FieldCore,
  map: (snap: ParticipationSnapshot) => ParticipationSnapshot,
): FieldCore {
  return {
    ...core,
    stores: {
      ...core.stores,
      participation: mapStore(core.stores.participation, map),
    },
  };
}

function withTeamAlertsSnapshot(core: FieldCore, snapshot: TeamAlertsSnapshot): FieldCore {
  return {
    ...core,
    stores: {
      ...core.stores,
      teamAlerts: {
        getSnapshot: () => snapshot,
        subscribe: () => () => {},
      },
    },
  };
}

async function storedAlertCopies(storage: KeyValueStorage): Promise<unknown[]> {
  const entries = await storage.entries<unknown>();
  return entries.flatMap(({ value }) => {
    const copies = (value as { teamAlerts?: unknown[] } | undefined)?.teamAlerts;
    return Array.isArray(copies) ? copies : [];
  });
}

const SAMPLE_SOS_COPY: TeamAlertCopy = {
  alertId: 'a-sos-1',
  type: 'sos',
  level: 'critical',
  state: 'open',
  isOpen: true,
  isAcknowledged: false,
  concernsParticipationId: 'member-1',
  position: { lonLat: [34.92812, 31.78262], accuracyM: 8 },
  raisedAt: '2026-12-09T08:58:00.000Z',
  updatedAt: '2026-12-09T08:58:01.000Z',
  recipientSeq: 2,
};

describe('S9-12 AC 1: Team Leader gating and My team entry', () => {
  it.each([
    {
      lang: 'he' as const,
      sheetToggle: 'פרטי המשימה והצוות',
      entry: 'הצוות שלי',
      leaderChip: 'הצוות בהובלתך',
      unavailable: 'רשימת חברי הצוות עדיין לא זמינה בגרסה הזו.',
    },
    {
      lang: 'en' as const,
      sheetToggle: 'Task and team details',
      entry: 'My team',
      leaderChip: 'You lead this team',
      unavailable: 'The member list is not available in this version.',
    },
  ])(
    'shows My team entry, team name, and leader chip when team.isLeader is true ($lang)',
    async ({ lang, sheetToggle, entry, leaderChip, unavailable }) => {
      const { core } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
      renderApp({ lang, route: '/field', core });

      fireEvent.click(screen.getByRole('button', { name: sheetToggle }));
      const entryButton = screen.getByRole('button', { name: entry });
      fireEvent.click(entryButton);

      expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'team');
      expect(screen.getByRole('heading', { level: 1, name: 'Team 3' })).toBeTruthy();
      expect(screen.getByText(leaderChip)).toBeTruthy();
      expect(screen.getByText(unavailable)).toBeTruthy();
    },
  );

  it('hides entry, screens, and red strip when isLeader is false', async () => {
    const { core: base } = await createJoinedCore({
      fixture: demoFixture(),
      advanceAfterJoinMs: 6000,
    });
    const core = withTeamAlertsSnapshot(base, {
      items: [SAMPLE_SOS_COPY],
      open: [SAMPLE_SOS_COPY],
      openCritical: [SAMPLE_SOS_COPY],
    });

    const { unmount } = renderApp({ lang: 'en', route: '/field', core });
    fireEvent.click(screen.getByRole('button', { name: 'Task and team details' }));
    expect(screen.queryByRole('button', { name: 'My team' })).toBeNull();
    expect(screen.queryByRole('button', { name: /SOS · Team member/ })).toBeNull();
    unmount();

    const view = renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'field');
    view.unmount();

    renderApp({ lang: 'en', route: '/team/alerts', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'field');
  });

  it('hides entry, screens, and red strip when the participant has no team', async () => {
    // Do not advance past 2 s so the participant is joined with no team yet.
    const { core: base } = await createJoinedCore({ advanceAfterJoinMs: 0 });
    const core = withTeamAlertsSnapshot(base, {
      items: [SAMPLE_SOS_COPY],
      open: [SAMPLE_SOS_COPY],
      openCritical: [SAMPLE_SOS_COPY],
    });

    const { unmount } = renderApp({ lang: 'en', route: '/field', core });
    fireEvent.click(screen.getByRole('button', { name: 'Task and team details' }));
    expect(screen.queryByRole('button', { name: 'My team' })).toBeNull();
    expect(screen.queryByRole('button', { name: /SOS · Team member/ })).toBeNull();
    unmount();

    const view = renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'field');
    view.unmount();

    renderApp({ lang: 'en', route: '/team/alerts', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'field');
  });

  it('hides entry, screens, and red strip when fieldDataAvailable is false', async () => {
    const { core: base } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    const core = withParticipationTransform(base, (snap) =>
      snap.phase === 'participating'
        ? { ...snap, view: { ...snap.view, fieldDataAvailable: false } }
        : snap,
    );

    const { unmount } = renderApp({ lang: 'en', route: '/field', core });
    fireEvent.click(screen.getByRole('button', { name: 'Task and team details' }));
    expect(screen.queryByRole('button', { name: 'My team' })).toBeNull();
    expect(screen.queryByRole('button', { name: /SOS · Team member/ })).toBeNull();
    unmount();

    const view = renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'field');
    view.unmount();

    renderApp({ lang: 'en', route: '/team/alerts', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'field');
  });
});

describe('S9-12 AC 2: Team assignment card and strict read-only behavior', () => {
  it.each([
    {
      lang: 'he' as const,
      stateText: 'התקבלה',
      sweepText: 'רוחב סריקה 20 מ׳',
      allMembers: 'כל חברי הצוות עובדים על המשימה',
      offeredNote: 'עדיין אי אפשר לאשר מהאפליקציה. פנו לחמ״ל.',
    },
    {
      lang: 'en' as const,
      stateText: 'Accepted',
      sweepText: 'Sweep width 20 m',
      allMembers: 'All team members work on this task',
      offeredNote: 'Accepting from the field app is not available yet. Contact C2.',
    },
  ])(
    'shows task name, state, sweep width, instructions, and all-members note ($lang)',
    async ({ lang, stateText, sweepText, allMembers, offeredNote }) => {
      const { core } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
      renderApp({ lang, route: '/team', core });

      expect(screen.getByText('North grove, lane sweep')).toBeTruthy();
      expect(screen.getByText(stateText)).toBeTruthy();
      expect(screen.getByText(sweepText)).toBeTruthy();
      expect(
        screen.getByText('Walk east-west lanes 20 m apart. Check under the pines.'),
      ).toBeTruthy();
      expect(screen.getByText(allMembers)).toBeTruthy();
      expect(screen.queryByText(offeredNote)).toBeNull();
    },
  );

  it('shows the offered not-available-yet note when assignment state is offered', async () => {
    const { core: base } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    const core = withParticipationTransform(base, (snap) =>
      snap.phase === 'participating' && snap.view.assignment
        ? {
            ...snap,
            view: {
              ...snap.view,
              assignment: { ...snap.view.assignment, state: 'offered' },
            },
          }
        : snap,
    );

    const view = renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByText('Offered')).toBeTruthy();
    expect(
      screen.getByText('Accepting from the field app is not available yet. Contact C2.'),
    ).toBeTruthy();
    view.unmount();

    renderApp({ lang: 'he', route: '/team', core });
    expect(screen.getByText('הוצעה')).toBeTruthy();
    expect(screen.getByText('עדיין אי אפשר לאשר מהאפליקציה. פנו לחמ״ל.')).toBeTruthy();
  });

  it('shows the empty assignment state when the team has no task', async () => {
    const { core: base } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    const core = withParticipationTransform(base, (snap) => {
      if (snap.phase !== 'participating' || !snap.view.assignment) return snap;
      const { assignment: removed, ...rest } = snap.view;
      void removed;
      return { ...snap, view: rest };
    });

    const view = renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByText('No task for your team yet')).toBeTruthy();
    view.unmount();

    renderApp({ lang: 'he', route: '/team', core });
    expect(screen.getByText('עדיין אין משימה לצוות')).toBeTruthy();
  });

  it('sends zero gateway requests when interacting with every control on Team Leader screens', async () => {
    const fixture = teamLeaderFixture();
    const gateway = track(new LoopbackFieldGateway({ fixture, clock: systemClock }));
    const storage = createMemoryStorage();
    const core = track(
      createCore({
        gateway,
        clock: systemClock,
        storage,
        visibility: createSettableSignal(true),
        device: createMemoryDevice(),
        user: {
          userId: fixture.user.userId,
          displayName: fixture.user.displayName,
          capabilities: fixture.user.capabilities,
        },
        random: () => 0.5,
      }),
    );

    await core.ready;
    await core.signIn();
    await core.refreshIncidents();
    core.selectIncident(EXERCISE_ID);
    core.acceptDataNotice();
    core.acknowledgeKeepOpen();
    expect((await core.join()).ok).toBe(true);
    await advance(6000);

    const methods: (keyof FieldGateway)[] = [
      'uploadBatch',
      'sendPriorityEvent',
      'pullDownlink',
      'ackDownlink',
      'listIncidents',
      'requestJoin',
      'getParticipation',
      'changeState',
    ];
    const spies = methods.map((method) => vi.spyOn(gateway, method));

    renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'team');

    // No Acknowledge, Accept, Reject, or Distribute controls exist.
    expect(
      screen.queryByRole('button', { name: /acknowledge|accept|reject|distribute/i }),
    ).toBeNull();

    // Navigate Team -> Team alerts -> Back to Team -> Back to Field -> Strip to Team alerts -> Back to Field.
    fireEvent.click(screen.getByRole('button', { name: 'Team alerts' }));
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'teamAlerts');
    expect(
      screen.queryByRole('button', { name: /acknowledge|accept|reject|distribute/i }),
    ).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'team');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'field');

    fireEvent.click(screen.getByRole('button', { name: /SOS · Team member/ }));
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'teamAlerts');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'field');

    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});

describe('S9-12 AC 3: Team alert copies, replacement, and unknown types', () => {
  it('shows open copies in Needs attention with age and distance/direction, and all copies ordered in Team alerts', async () => {
    const { core } = await createJoinedCore({ advanceAfterJoinMs: 6000 });

    const view = renderApp({ lang: 'en', route: '/team', core });
    const list = screen.getByRole('list');
    const items = within(list).getAllByRole('listitem');
    // Only open copies (SOS and Critical finding); resolved Battery critical is excluded.
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('SOS')).toBeTruthy();
    expect(within(items[0]!).getByText('Critical')).toBeTruthy();
    expect(within(items[0]!).getByText('Team member')).toBeTruthy();
    expect(within(items[0]!).getByText('2 min ago')).toBeTruthy();
    expect(within(items[0]!).getByText(/\d+ m (N|NE|E|SE|S|SW|W|NW)/)).toBeTruthy();

    expect(within(items[1]!).getByText('Critical finding')).toBeTruthy();
    expect(within(items[1]!).getByText('10 min ago')).toBeTruthy();
    expect(within(items[1]!).getByText('C2 acknowledged')).toBeTruthy();
    expect(screen.queryByText('Battery critical')).toBeNull();
    view.unmount();

    // Team alerts shows all 3: open first, then resolved, newest first.
    renderApp({ lang: 'en', route: '/team/alerts', core });
    const allItems = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(allItems).toHaveLength(3);
    expect(within(allItems[0]!).getByText('SOS')).toBeTruthy();
    expect(within(allItems[0]!).getByText('Open')).toBeTruthy();
    expect(within(allItems[1]!).getByText('Critical finding')).toBeTruthy();
    expect(within(allItems[1]!).getByText('C2 acknowledged')).toBeTruthy();
    expect(within(allItems[2]!).getByText('Battery critical')).toBeTruthy();
    expect(within(allItems[2]!).getByText('Warning')).toBeTruthy();
    expect(within(allItems[2]!).getByText('Resolved')).toBeTruthy();
    expect(within(allItems[2]!).getByText('20 min ago')).toBeTruthy();
  });

  it('replaces a copy on acknowledge and moves it out of Needs attention when resolved', async () => {
    const { core } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    renderApp({ lang: 'he', route: '/team', core });

    // Acknowledge the SOS copy: still in Needs attention, now showing C2 acknowledged.
    expect(core.dev?.trigger('team-alert-sos-acknowledged')).toBe(true);
    await advance(6000);
    const itemsAfterAck = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(itemsAfterAck).toHaveLength(2);
    expect(within(itemsAfterAck[0]!).getByText('SOS')).toBeTruthy();
    expect(within(itemsAfterAck[0]!).getByText('החמ״ל אישר קבלה')).toBeTruthy();

    // Resolve the SOS copy: leaves Needs attention, stays in Team alerts as Resolved.
    expect(core.dev?.trigger('team-alert-sos-resolved')).toBe(true);
    await advance(6000);
    const itemsAfterResolve = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(itemsAfterResolve).toHaveLength(1);
    expect(within(itemsAfterResolve[0]!).getByText('ממצא קריטי')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'התראות הצוות' }));
    const allItems = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(allItems).toHaveLength(3);
    expect(within(allItems[1]!).getByText('SOS')).toBeTruthy();
    expect(within(allItems[1]!).getByText('טופלה')).toBeTruthy();
  });

  it('renders an unknown alert type with the generic label and omits place when position is missing', async () => {
    const { core } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    expect(core.dev?.trigger('team-alert-unknown-type')).toBe(true);
    await advance(6000);

    const view = renderApp({ lang: 'en', route: '/team/alerts', core });
    const enItems = within(screen.getByRole('list')).getAllByRole('listitem');
    // Unknown type is newest (09:01Z) so it appears first.
    const unknownRow = enItems[0]!;
    expect(within(unknownRow).getAllByText('Alert').length).toBeGreaterThanOrEqual(2);
    expect(within(unknownRow).queryByText(/\d+ m /)).toBeNull();
    view.unmount();

    renderApp({ lang: 'he', route: '/team/alerts', core });
    const heUnknownRow = within(screen.getByRole('list')).getAllByRole('listitem')[0]!;
    expect(within(heUnknownRow).getAllByText('התראה').length).toBeGreaterThanOrEqual(2);
  });

  it('deduplicates Needs attention to one row per concernsParticipationId, keeping highest severity', () => {
    const memberWarn: TeamAlertCopy = {
      ...SAMPLE_SOS_COPY,
      alertId: 'a-warn-1',
      type: 'battery-critical',
      level: 'warning',
      raisedAt: '2026-12-09T08:59:00.000Z',
    };
    const anonymous1: TeamAlertCopy = {
      ...SAMPLE_SOS_COPY,
      alertId: 'a-anon-1',
      concernsParticipationId: null,
    };
    const anonymous2: TeamAlertCopy = {
      ...SAMPLE_SOS_COPY,
      alertId: 'a-anon-2',
      concernsParticipationId: null,
    };
    // Warning arrives newer, then critical for same member -> critical wins; null participants stay distinct.
    const result = needsAttentionCopies([memberWarn, SAMPLE_SOS_COPY, anonymous1, anonymous2]);
    expect(result.map((c) => c.alertId)).toEqual(['a-sos-1', 'a-anon-1', 'a-anon-2']);
  });

  it('shows empty states when there are no open alerts or no team alerts at all', async () => {
    const { core: base } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    const emptyCore = withTeamAlertsSnapshot(base, { items: [], open: [], openCritical: [] });

    const view = renderApp({ lang: 'en', route: '/team', core: emptyCore });
    expect(screen.getByText('No open alerts in your team')).toBeTruthy();
    view.unmount();

    renderApp({ lang: 'en', route: '/team/alerts', core: emptyCore });
    expect(screen.getByText('No team alerts')).toBeTruthy();
  });
});

describe('S9-12 AC 4: Persistent red strip and alert toasts (ADR-0025 rule 13)', () => {
  it('shows the red strip on the field screen while open critical exists, never a takeover, and hides it when resolved', async () => {
    // Use a single-critical fixture variant so resolving SOS clears all open critical copies.
    const baseFixture = teamLeaderFixture();
    const singleCriticalFixture = {
      ...baseFixture,
      events: baseFixture.events.filter((e) => e.id !== 'team-alert-finding-acknowledged'),
    };
    const { core } = await createJoinedCore({
      fixture: singleCriticalFixture,
      advanceAfterJoinMs: 6000,
    });

    renderApp({ lang: 'en', route: '/field', core });
    // Red strip visible; no takeover alertdialog.
    const strip = screen.getByRole('button', { name: /SOS · Team member · 2 min ago/ });
    expect(strip).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // Resolve the SOS -> red strip disappears.
    expect(core.dev?.trigger('team-alert-sos-resolved')).toBe(true);
    await advance(6000);
    expect(screen.queryByRole('button', { name: /SOS · Team member/ })).toBeNull();
  });

  it('shows alert toasts using team.alerts.toast, capped at 2 and hidden during a takeover', async () => {
    const { core } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    renderApp({ lang: 'en', route: '/field', core });

    // Join triggers team-changed notification + 3 alert copies -> at most 2 toasts visible at once.
    const toasts = screen.getAllByRole('status');
    expect(toasts.length).toBeLessThanOrEqual(2);
    expect(screen.getByText('Team alert: SOS')).toBeTruthy();

    // Trigger a critical broadcast takeover -> alert toasts must not appear over a takeover.
    expect(core.dev?.trigger('critical-broadcast')).toBe(true);
    await advance(6000);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(screen.queryByText(/Team alert:/)).toBeNull();
  });
});

describe('S9-12 AC 5: Purge, check-out, and new participation clear copies and close Team Leader screens', () => {
  it('clears store, storage, and makes Team Leader screens unreachable after participation-removed', async () => {
    const { core, storage } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    expect(core.stores.teamAlerts.getSnapshot().items).toHaveLength(3);
    expect(await storedAlertCopies(storage)).toHaveLength(3);

    expect(core.dev?.trigger('participation-removed')).toBe(true);
    await advance(6000);

    expect(core.stores.teamAlerts.getSnapshot().items).toEqual([]);
    expect(await storedAlertCopies(storage)).toEqual([]);

    const view = renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'disconnected');
    view.unmount();

    renderApp({ lang: 'en', route: '/team/alerts', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'disconnected');
  });

  it('clears store, storage, and makes Team Leader screens unreachable after incident-disconnect', async () => {
    const { core, storage } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    expect(await storedAlertCopies(storage)).toHaveLength(3);

    expect(core.dev?.trigger('incident-disconnect')).toBe(true);
    await advance(6000);

    expect(core.stores.teamAlerts.getSnapshot().items).toEqual([]);
    expect(await storedAlertCopies(storage)).toEqual([]);

    const view = renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'disconnected');
    view.unmount();

    renderApp({ lang: 'en', route: '/team/alerts', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'disconnected');
  });

  it('clears store, storage, and makes Team Leader screens unreachable after check-out and on a new participation', async () => {
    const { core, storage } = await createJoinedCore({ advanceAfterJoinMs: 6000 });
    expect(await storedAlertCopies(storage)).toHaveLength(3);

    expect((await core.checkOut()).ok).toBe(true);
    await advance(30_000);
    expect(core.stores.participation.getSnapshot().phase).toBe('checked-out');
    expect(core.stores.teamAlerts.getSnapshot().items).toEqual([]);
    expect(await storedAlertCopies(storage)).toEqual([]);

    const view = renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'checkedOut');
    view.unmount();

    // Start a new participation (before leader assignment): no prior copies, screens unreachable.
    core.finishCheckOut();
    await core.refreshIncidents();
    core.selectIncident(EXERCISE_ID);
    core.acceptDataNotice();
    expect((await core.join()).ok).toBe(true);
    expect(core.stores.teamAlerts.getSnapshot().items).toEqual([]);
    expect(await storedAlertCopies(storage)).toEqual([]);

    renderApp({ lang: 'en', route: '/team', core });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'field');
  });
});
