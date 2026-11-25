import { act, render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { createManualClock } from '../../test/manual-clock';
import { NowProvider, useNow } from './use-now';

function Seconds() {
  return <p>{useNow() / 1000}</p>;
}

describe('NowProvider and useNow (conventions §4 rule 5)', () => {
  test('ticks once per second with the injected clock, and not before', () => {
    const clock = createManualClock(10_000);
    render(
      <NowProvider clock={clock}>
        <Seconds />
      </NowProvider>,
    );
    expect(screen.getByText('10')).toBeInTheDocument();
    act(() => clock.advance(999));
    expect(screen.getByText('10')).toBeInTheDocument();
    act(() => clock.advance(1));
    expect(screen.getByText('11')).toBeInTheDocument();
    act(() => clock.advance(3000));
    expect(screen.getByText('14')).toBeInTheDocument();
  });

  test('one timer serves every component, and it stops with the provider', () => {
    const clock = createManualClock(0);
    const { unmount } = render(
      <NowProvider clock={clock}>
        <Seconds />
        <Seconds />
        <Seconds />
      </NowProvider>,
    );
    expect(clock.pending()).toBe(1);
    unmount();
    expect(clock.pending()).toBe(0);
  });

  test('without a provider it is an error, not a wrong time', () => {
    expect(() => render(<Seconds />)).toThrow('NowProvider');
  });
});
