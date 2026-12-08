import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { renderApp } from '../../test/render-app';

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-07T08:00:00.000Z'), shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

test('the developer panel opens at /__dev in dev builds and drives the loopback', async () => {
  renderApp({ route: '/__dev', lang: 'en' });
  expect(
    await screen.findByRole('heading', { name: 'Developer panel', level: 1 }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: /^critical-broadcast \(manual\)/ }),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Lose network' }));
  expect(await screen.findByRole('button', { name: 'Restore network' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Restore network' }));

  fireEvent.click(screen.getByRole('button', { name: 'Clock 5×' }));
  await vi.waitFor(() =>
    expect(screen.getByRole('button', { name: 'Clock 5×' })).toHaveAttribute(
      'aria-pressed',
      'true',
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Clock 1×' }));

  fireEvent.click(screen.getByRole('button', { name: 'Sign in (fixture user)' }));
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(screen.getByText('session')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge keep open' }));
  fireEvent.click(screen.getByRole('button', { name: 'Enable sound' }));
  await act(() => vi.advanceTimersByTimeAsync(10));
  // The readiness store's live snapshot shows both.
  expect(screen.getByText(/"appKeepOpenAcknowledged": true/)).toHaveTextContent(
    '"soundEnabled": true',
  );
});
