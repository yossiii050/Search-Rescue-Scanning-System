import { screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { renderWithLocale } from '../../test/render-with-locale';
import { createStaticIncidentStore, incidentSummary } from '../../test/static-incident-store';
import { IncidentStoreProvider, type IncidentState } from '../incident-state';
import { DisconnectedBanner } from './disconnected-banner';

function render(disconnectedAt: string | undefined, lang: 'en' | 'he') {
  const base = createStaticIncidentStore('real', 'inc-1');
  const state = {
    ...base.store.getState(),
    incident: { ...incidentSummary('inc-1', 'real'), ...(disconnectedAt && { disconnectedAt }) },
  };
  const incidentStore = { ...base, store: createStore<IncidentState>(() => state) };
  return renderWithLocale(
    <IncidentStoreProvider incidentStore={incidentStore}>
      <DisconnectedBanner />
    </IncidentStoreProvider>,
    { lang },
  );
}

describe('DisconnectedBanner (S13-05, FR-1008)', () => {
  test.each([
    { lang: 'en' as const, label: 'DISCONNECTED' },
    { lang: 'he' as const, label: 'מנותק' },
  ])('marks a disconnected incident in $lang', ({ lang, label }) => {
    render('2026-12-29T10:00:00.000Z', lang);
    expect(screen.getByRole('status')).toHaveTextContent(label);
  });

  test('shows nothing while the incident is connected', () => {
    render(undefined, 'en');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
