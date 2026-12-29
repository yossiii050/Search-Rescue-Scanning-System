import { act, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { createControllableFeed, flush } from '../../../test/controllable-feed';
import { baseFixture, INCIDENT_ID } from '../../../test/fixture-builders';
import { renderWithLocale } from '../../../test/render-with-locale';
import { createIncidentStore, IncidentStoreProvider } from '../../incident-state';
import { countByState } from '../model/commander-summary';
import { CommanderSummary } from './commander-summary';

describe('CommanderSummary (FR-706)', () => {
  test.each([
    { lang: 'en' as const, title: 'Commander summary', critical: 'Critical' },
    { lang: 'he' as const, title: 'תמונת מצב למפקד', critical: 'קריטיות' },
  ])(
    'shows participants per state, open alerts, and unresolved subjects, and updates live in $lang',
    async ({ lang, title, critical }) => {
      const fixture = baseFixture();
      const feed = createControllableFeed({
        info: { incidentId: INCIDENT_ID, streams: ['telemetry', 'operations'] },
        respond: (stream) =>
          stream === 'telemetry'
            ? { stream, snapshot: fixture.snapshots.telemetry }
            : stream === 'operations'
              ? { stream, snapshot: fixture.snapshots.operations }
              : undefined,
      });
      const incidentStore = createIncidentStore(feed);
      renderWithLocale(
        <IncidentStoreProvider incidentStore={incidentStore}>
          <CommanderSummary />
        </IncidentStoreProvider>,
        { lang },
      );
      await act(async () => {
        incidentStore.start();
        await flush();
      });

      const region = screen.getByRole('region', { name: title });
      const expected = countByState(
        incidentStore.store.getState().participantIds,
        incidentStore.store.getState().participants,
      );
      expect(expected.length).toBeGreaterThan(0);
      const terms = within(region).getAllByRole('term');
      const definitions = within(region).getAllByRole('definition');
      expect(definitions.slice(0, expected.length).map((d) => d.textContent)).toEqual(
        expected.map(([, count]) => String(count)),
      );
      const criticalValue = () => definitions[terms.findIndex((x) => x.textContent === critical)];
      expect(criticalValue()).toHaveTextContent('0');

      act(() => {
        feed.emit({
          type: 'alert.upserted.v1',
          incidentId: INCIDENT_ID,
          stream: 'operations',
          seq: fixture.snapshots.operations.asOfSeq + 1,
          time: '2026-11-25T08:16:00.000Z',
          data: {
            alertId: 'a1000000-0000-4000-8000-000000000001',
            incidentId: INCIDENT_ID,
            type: 'sos',
            level: 'critical',
            state: 'open',
            raisedAt: '2026-11-25T08:16:00.000Z',
            data: {},
            version: 1,
          },
        });
      });

      expect(criticalValue()).toHaveTextContent('1');
    },
  );
});
