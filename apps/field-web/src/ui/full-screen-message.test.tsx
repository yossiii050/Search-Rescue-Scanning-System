import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { FullScreenMessage } from './full-screen-message';

function renderMessage(onAcknowledge: () => void) {
  return render(
    <FullScreenMessage
      title="Evacuate now"
      countLabel="1 / 2"
      ackLabel="Acknowledge"
      onAcknowledge={onAcknowledge}
    >
      Flash flood warning.
    </FullScreenMessage>,
  );
}

test('renders as an alertdialog and moves focus to acknowledge (FR-805)', () => {
  renderMessage(vi.fn());
  const dialog = screen.getByRole('alertdialog', { name: 'Evacuate now' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(screen.getByRole('button', { name: 'Acknowledge' })).toHaveFocus();
});

test('Escape does not dismiss; only acknowledge does (FR-805)', () => {
  const onAcknowledge = vi.fn();
  renderMessage(onAcknowledge);
  fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
  expect(onAcknowledge).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));
  expect(onAcknowledge).toHaveBeenCalledTimes(1);
});
