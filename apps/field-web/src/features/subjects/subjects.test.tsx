import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLoopbackCore,
  createMemoryDevice,
  createMemoryStorage,
  demoFixture,
  type FieldCore,
  type FieldSubject,
} from '../../core';
import { renderApp } from '../../test/render-app';

vi.mock('../../map', () => ({ FieldMap: () => <div role="presentation" /> }));

const DANA: FieldSubject = {
  subjectId: 'subject-1',
  displayLabel: 'Dana',
  age: 7,
  clothing: 'Red jacket',
  hasPhoto: true,
  photoVersion: 1,
};

const cores: FieldCore[] = [];
const urls = new Set<string>();

beforeEach(() => {
  // jsdom has no object URLs.
  let next = 0;
  URL.createObjectURL = () => {
    const url = `blob:subject-${++next}`;
    urls.add(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => void urls.delete(url);
});

afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
  urls.clear();
});

async function joinedCore(joinAnswer: 'joined' | 'pending-approval' = 'joined') {
  const core = createLoopbackCore({
    fixture: demoFixture(),
    storage: createMemoryStorage(),
    device: createMemoryDevice(),
    fixIntervalMs: 25,
  });
  cores.push(core);
  await core.signIn();
  await core.refreshIncidents();
  const incidents = core.stores.incidents.getSnapshot();
  const open =
    incidents.status === 'ready' ? incidents.items.find((i) => i.acceptingJoins) : undefined;
  if (!open) throw new Error('fixture holds an open incident');
  core.selectIncident(open.incidentId);
  core.acceptDataNotice();
  await core.enableLocation();
  await waitFor(() => expect(core.stores.readiness.getSnapshot().positionFix).toBe(true), {
    timeout: 4000,
  });
  core.acknowledgeKeepOpen();
  core.dev?.setJoinAnswer(joinAnswer);
  core.dev?.setSubjects([DANA]);
  expect((await core.join()).ok).toBe(true);
  return core;
}

describe('who we are looking for (FR-209, FR-1001)', () => {
  it('shows the photo and the fields the server sends, and nothing else', async () => {
    const core = await joinedCore();
    renderApp({ core, lang: 'en', route: '/subjects' });
    expect(await screen.findByRole('heading', { name: 'Dana' })).toBeTruthy();
    expect(screen.getByText('Red jacket')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Photo of Dana' }).getAttribute('src')).toMatch(
      /^blob:/,
    );
    expect(screen.queryByText('Equipment')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('heading', { name: 'Dana' })).toBeNull();
    expect(urls.size).toBe(0);
  });

  it('is written in Hebrew too', async () => {
    const core = await joinedCore();
    renderApp({ core, lang: 'he', route: '/subjects' });
    expect(await screen.findByRole('img', { name: 'תמונה של Dana' })).toBeTruthy();
    expect(screen.getByText('לבוש')).toBeTruthy();
  });

  it('keeps what was read when the network is lost, and says it may be out of date', async () => {
    const core = await joinedCore();
    expect((await core.getSubjects())?.items).toHaveLength(1);
    core.dev?.setNetworkLost(true);
    const held = await core.getSubjects();
    expect(held?.stale).toBe(true);
    expect(held?.items[0]?.photo).toBeDefined();
  });

  it('holds nothing after the check-out (FR-1009, FR-1010)', async () => {
    const core = await joinedCore();
    expect((await core.getSubjects())?.items).toHaveLength(1);
    await act(async () => {
      await core.checkOut();
    });
    await waitFor(() => expect(core.stores.participation.getSnapshot().phase).toBe('checked-out'), {
      timeout: 8000,
    });
    expect(await core.getSubjects()).toBeUndefined();
  }, 15_000);

  it('shows a pending request nothing (FR-1002)', async () => {
    const core = await joinedCore('pending-approval');
    renderApp({ core, lang: 'en', route: '/subjects' });
    expect(screen.queryByRole('heading', { name: 'Who we are looking for' })).toBeNull();
    expect((await core.getSubjects())?.items ?? []).toHaveLength(0);
  });
});
