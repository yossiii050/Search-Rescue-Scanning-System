import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { announceCommandDone, CommandFeedback } from './command-feedback';

describe('command feedback (S14-04)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('announces an accepted command in a polite live region and then clears the message', () => {
    render(<CommandFeedback message="Done" />);
    const region = screen.getByRole('log');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toBeEmptyDOMElement();

    act(() => announceCommandDone());
    expect(region).toHaveTextContent('Done');

    act(() => vi.advanceTimersByTime(4_000));
    expect(region).toBeEmptyDOMElement();
  });

  test('announces a second command again while the first message is still shown', () => {
    render(<CommandFeedback message="Done" />);

    act(() => announceCommandDone());
    const first = screen.getByText('Done');
    act(() => vi.advanceTimersByTime(2_000));
    act(() => announceCommandDone());

    expect(screen.getByText('Done')).not.toBe(first);
    act(() => vi.advanceTimersByTime(3_000));
    expect(screen.getByText('Done')).toBeInTheDocument();
  });
});
