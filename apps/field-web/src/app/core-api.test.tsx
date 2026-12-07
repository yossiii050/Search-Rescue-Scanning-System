// S8-02 AC 1: a UI written only against core/index.ts, core/react.ts, and the field fixture runs without a backend.
// The placeholder screens below show live store values while the test walks demo steps 4 to 12.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createLoopbackCore, type FieldCore } from '../core';
import {
  CoreProvider,
  useCollection,
  useCore,
  useDownlink,
  useIncidents,
  useLink,
  useMapData,
  useOutbox,
  useParticipation,
} from '../core/react';

function Incidents() {
  const core = useCore();
  const { items, status } = useIncidents();
  return (
    <section aria-label="incidents" data-status={status}>
      {items.map((incident) => (
        <button
          key={incident.incidentId}
          type="button"
          disabled={!incident.acceptingJoins}
          onClick={() => {
            core.selectIncident(incident.incidentId);
            core.acceptDataNotice();
            void core.join();
          }}
        >
          {incident.name}
        </button>
      ))}
    </section>
  );
}

function Field() {
  const p = useParticipation();
  const collection = useCollection();
  const link = useLink();
  const map = useMapData();
  if (p.phase === 'checked-out')
    return (
      <p aria-label="summary">{`checked-out ${p.summary.taskOutcome ?? ''} unsent ${p.summary.unsentReports}`}</p>
    );
  if (p.phase !== 'participating') return <p aria-label="phase">{p.phase}</p>;
  return (
    <dl aria-label="field">
      <dt>state</dt>
      <dd aria-label="state">{p.view.participation.state}</dd>
      <dt>collection</dt>
      <dd aria-label="collection">{collection.state}</dd>
      <dt>task</dt>
      <dd aria-label="task">{map.taskArea?.taskName ?? '-'}</dd>
      <dt>position</dt>
      <dd aria-label="position">
        {map.ownPosition ? map.ownPosition.lonLat.map((n) => n.toFixed(4)).join(',') : '-'}
      </dd>
      <dt>link</dt>
      <dd aria-label="link">
        {link.bufferedCount === 0 ? 'sent' : `saving ${link.bufferedCount}`}
      </dd>
      <dt>check-out</dt>
      <dd aria-label="check-out">{p.checkOut.status}</dd>
    </dl>
  );
}

function Sos() {
  const { events } = useOutbox();
  const sos = events.findLast((e) => e.type === 'sos');
  return (
    <p aria-label="sos">{sos ? `${sos.delivery}${sos.resolution ? ' resolved' : ''}` : '-'}</p>
  );
}

function Takeover() {
  const core = useCore();
  const { takeover } = useDownlink();
  const first = takeover[0];
  if (!first) return null;
  return (
    <div role="alertdialog" aria-label="critical message">
      <p>{`${first.templateCode ?? first.text} (1 of ${takeover.length})`}</p>
      <button type="button" onClick={() => void core.acknowledge(first.messageId)}>
        Acknowledge
      </button>
    </div>
  );
}

function PlaceholderApp({ core }: { core: FieldCore }) {
  return (
    <CoreProvider core={core}>
      <Incidents />
      <Field />
      <Sos />
      <Takeover />
    </CoreProvider>
  );
}

let core: FieldCore;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-07T08:00:00.000Z') });
  core = createLoopbackCore();
});
afterEach(() => {
  core.dispose();
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const value = (label: string) => screen.getByLabelText(label).textContent;

test('placeholder screens show live core values through the whole field flow, with no backend', async () => {
  render(<PlaceholderApp core={core} />);

  // Step 4: the incident list from the fixture.
  await act(async () => {
    await core.signIn();
    await core.refreshIncidents();
  });
  const list = screen.getByRole('region', { name: 'incidents' });
  expect(within(list).getByRole('button', { name: 'Exercise – Ben Shemen forest' })).toBeEnabled();
  expect(within(list).getByRole('button', { name: 'Missing hiker – Nahal Kziv' })).toBeDisabled();

  // Step 5: join, the fixture answers joined; the task area follows.
  fireEvent.click(within(list).getByRole('button', { name: 'Exercise – Ben Shemen forest' }));
  await advance(0);
  expect(value('state')).toBe('joined');
  await advance(6000);
  expect(value('task')).toBe('North grove, lane sweep');
  expect(value('position')).toMatch(/^34\.92\d+,31\.78\d+$/);

  // Step 7: scanning, the position moves and the reports get through.
  await act(async () => void (await core.startScan()));
  await advance(12_000);
  expect(value('state')).toBe('scanning');
  expect(value('collection')).toBe('scanning');
  expect(value('link')).toMatch(/^(sent|saving [1-2])$/);

  // Step 10: SOS, pending then delivered, then cancelled as a false alarm and resolved.
  let eventId = '';
  await act(async () => {
    const sent = await core.sendPriority('sos');
    eventId = sent.ok ? sent.eventId : '';
  });
  await advance(0);
  expect(value('sos')).toBe('delivered');
  await act(async () => void (await core.cancelAsFalseAlarm(eventId)));
  await advance(8000);
  expect(value('sos')).toBe('delivered resolved');

  // Step 11: the critical broadcast takes over until acknowledged.
  act(() => void core.dev?.trigger('critical-broadcast'));
  await advance(6000);
  const dialog = screen.getByRole('alertdialog', { name: 'critical message' });
  expect(dialog).toHaveTextContent('search-ended-return (1 of 1)');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Acknowledge' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  // Step 12: check-out with an outcome, pending, then confirmed.
  await act(async () => void (await core.checkOut('partially-completed')));
  expect(value('check-out')).toBe('pending');
  await advance(8000);
  expect(value('summary')).toBe('checked-out partially-completed unsent 0');
});
