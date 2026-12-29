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
    const region = screen.getByRole('log', { name: 'Done' });
    expect(region).toBeEmptyDOMElement();

    act(() => announceCommandDone());
    expect(region).toHaveTextContent('Done');

    act(() => vi.advanceTimersByTime(4_000));
    expect(region).toBeEmptyDOMElement();
  });
});
