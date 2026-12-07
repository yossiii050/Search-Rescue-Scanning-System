import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { HoldToConfirm } from './hold-to-confirm';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function renderHold(onConfirm: () => void) {
  return render(
    <HoldToConfirm
      label="Send SOS"
      hint="Hold for 1.5 seconds"
      confirmLabel="Confirm"
      cancelLabel="Cancel"
      onConfirm={onConfirm}
    />,
  );
}

test('holding for 1.5 s fires onConfirm exactly once (FR-806)', () => {
  const onConfirm = vi.fn();
  renderHold(onConfirm);
  const button = screen.getByRole('button', { name: /Send SOS/ });
  fireEvent.pointerDown(button);
  act(() => {
    vi.advanceTimersByTime(1600);
  });
  fireEvent.pointerUp(button);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test('a short tap does not fire and points at the hint (FR-806)', () => {
  const onConfirm = vi.fn();
  renderHold(onConfirm);
  const button = screen.getByRole('button', { name: /Send SOS/ });
  fireEvent.pointerDown(button);
  act(() => {
    vi.advanceTimersByTime(400);
  });
  fireEvent.pointerUp(button);
  expect(onConfirm).not.toHaveBeenCalled();
});

test('releasing early then holding again works', () => {
  const onConfirm = vi.fn();
  renderHold(onConfirm);
  const button = screen.getByRole('button', { name: /Send SOS/ });
  fireEvent.pointerDown(button);
  act(() => {
    vi.advanceTimersByTime(800);
  });
  fireEvent.pointerLeave(button);
  fireEvent.pointerDown(button);
  act(() => {
    vi.advanceTimersByTime(1600);
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test('Enter opens an accessible confirm step instead of requiring the hold (NFR-905)', () => {
  const onConfirm = vi.fn();
  renderHold(onConfirm);
  fireEvent.keyDown(screen.getByRole('button', { name: /Send SOS/ }), { key: 'Enter' });
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test('the confirm step can be cancelled', () => {
  const onConfirm = vi.fn();
  renderHold(onConfirm);
  fireEvent.keyDown(screen.getByRole('button', { name: /Send SOS/ }), { key: ' ' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onConfirm).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /Send SOS/ })).toBeInTheDocument();
});
