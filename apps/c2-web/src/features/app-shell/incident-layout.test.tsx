import { screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, test, vi } from 'vitest';
import { renderWithLocale } from '../../test/render-with-locale';
import { IncidentLayout } from './incident-layout';

const mode = vi.hoisted(() => ({ current: 'exercise' as 'exercise' | 'real' }));
vi.mock('./incident-mode', () => ({ useIncidentMode: () => mode.current }));

function renderLayout() {
  return renderWithLocale(
    <MemoryRouter initialEntries={['/incidents/x/anything']}>
      <Routes>
        <Route path="incidents/:incidentId" element={<IncidentLayout />}>
          <Route path="anything" element={<p>content</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('IncidentLayout', () => {
  test('every nested incident screen gets the banner of an exercise incident', () => {
    mode.current = 'exercise';
    renderLayout();
    expect(screen.getByRole('note')).toHaveTextContent('EXERCISE');
    expect(screen.getByText('content')).toBeInTheDocument();
  });

  test('an incident that is not an exercise has no banner', () => {
    mode.current = 'real';
    renderLayout();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByText('content')).toBeInTheDocument();
  });
});
