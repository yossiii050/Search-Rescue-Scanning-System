import {
  createLoopbackCore,
  createMemoryStorage,
  teamLeaderFixture,
  type FieldCore,
  type ParticipationSnapshot,
  type ReadableStore,
} from '../../core';

function stripAssignmentStore(
  source: ReadableStore<ParticipationSnapshot>,
): ReadableStore<ParticipationSnapshot> {
  let lastSource: ParticipationSnapshot | null = null;
  let lastDerived: ParticipationSnapshot | null = null;
  return {
    getSnapshot() {
      const current = source.getSnapshot();
      if (current === lastSource && lastDerived) return lastDerived;
      lastSource = current;
      if (current.phase !== 'participating' || !current.view.assignment) {
        lastDerived = current;
        return current;
      }
      const { assignment: removed, ...viewWithoutAssignment } = current.view;
      void removed;
      lastDerived = { ...current, view: viewWithoutAssignment };
      return lastDerived;
    },
    subscribe: (listener) => source.subscribe(listener),
  };
}

/**
 * Dev-only fixture override selected via `?fixture=team-leader` or `?fixture=team-leader-no-task`.
 * Keeps `src/core` untouched while letting desk demos and Playwright WebKit screenshots drive
 * `teamLeaderFixture()` directly. Tree-shaken out of production builds (`import.meta.env.DEV`).
 */
export function createDevFixtureCore(): FieldCore | null {
  const fixture = new URLSearchParams(window.location.search).get('fixture');
  if (fixture !== 'team-leader' && fixture !== 'team-leader-no-task') return null;

  const base = createLoopbackCore({
    fixture: teamLeaderFixture(),
    storage: createMemoryStorage(),
  });
  if (fixture === 'team-leader') return base;

  return {
    ...base,
    stores: {
      ...base.stores,
      participation: stripAssignmentStore(base.stores.participation),
    },
  };
}
