import { act, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, test } from 'vitest';
import { createIncidentStore, IncidentStoreProvider } from '../incident-state';
import { createControllableFeed } from '../../test/controllable-feed';
import { INCIDENT_ID, incidentUpdatedMessage } from '../../test/fixture-builders';
import { renderWithLocale } from '../../test/render-with-locale';
import {
  createStaticIncidentStore,
  incidentSummary,
  type StaticIncident,
} from '../../test/static-incident-store';
import { IncidentLayout } from './incident-layout';

function renderLayout(
  incident: StaticIncident,
  options: { lang?: string; incidentId?: string } = {},
) {
  return renderWithLocale(
    <IncidentStoreProvider
      incidentStore={createStaticIncidentStore(incident, options.incidentId ?? 'x')}
    >
      <MemoryRouter initialEntries={['/incidents/x/anything']}>
        <Routes>
          <Route path="incidents/:incidentId" element={<IncidentLayout />}>
            <Route path="anything" element={<p>content</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </IncidentStoreProvider>,
    options.lang ? { lang: options.lang } : {},
  );
}

describe('IncidentLayout (FR-217, OQ-010)', () => {
  test('every nested incident screen gets the banner of an exercise incident', () => {
    renderLayout('exercise');
    expect(screen.getByRole('note')).toHaveTextContent('EXERCISE');
    expect(screen.getByText('content')).toBeInTheDocument();
  });

  test('a real incident has no banner', () => {
    renderLayout('real');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByText('content')).toBeInTheDocument();
  });

  test.each(['en', 'he'])(
    'while the mode is not known a neutral loading notice is shown and no banner is guessed (%s)',
    (lang) => {
      renderLayout('loading', { lang });
      expect(screen.getByRole('status')).toHaveTextContent(lang === 'en' ? 'Loading' : 'טוען');
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
      expect(screen.queryByText('content')).not.toBeInTheDocument();
    },
  );

  test('when the incident cannot be loaded the screens are not shown and there is no banner', () => {
    renderLayout('failed');
    expect(screen.getByRole('alert')).toHaveTextContent('cannot be shown');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.queryByText('content')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to incidents' })).toBeInTheDocument();
  });

  test('an incident mode this client does not know is not turned into a banner decision', () => {
    renderLayout('unknown-mode');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  test('the loaded incident must be the one in the URL: another incident never lends its banner', () => {
    renderLayout('exercise', { incidentId: 'other' });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.queryByText('content')).not.toBeInTheDocument();
  });
});

describe('IncidentLayout with the live incident store (OQ-010)', () => {
  test('shows the loading notice until the incident arrives, then follows its mode, also when it changes', async () => {
    const feed = createControllableFeed({
      info: { incidentId: INCIDENT_ID, streams: ['telemetry', 'operations'] },
      respond: (stream) =>
        stream === 'operations'
          ? {
              stream,
              snapshot: {
                asOfSeq: 0,
                incident: incidentSummary(INCIDENT_ID, 'exercise'),
                participants: [],
              },
            }
          : stream === 'telemetry'
            ? { stream, snapshot: { asOfSeq: 0, participants: [] } }
            : undefined,
    });
    const incidentStore = createIncidentStore(feed);
    renderWithLocale(
      <IncidentStoreProvider incidentStore={incidentStore}>
        <MemoryRouter initialEntries={[`/incidents/${INCIDENT_ID}/anything`]}>
          <Routes>
            <Route path="incidents/:incidentId" element={<IncidentLayout />}>
              <Route path="anything" element={<p>content</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </IncidentStoreProvider>,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    act(() => incidentStore.start());
    expect(await screen.findByRole('note')).toHaveTextContent('EXERCISE');
    expect(screen.getByText('content')).toBeInTheDocument();

    act(() => feed.emit(incidentUpdatedMessage(1, incidentSummary(INCIDENT_ID, 'real'))));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByText('content')).toBeInTheDocument();
  });
});
