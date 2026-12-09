import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { BottomSheet } from './bottom-sheet';

test('the grip toggles expansion and exposes aria-expanded (FR-803)', () => {
  const onExpandedChange = vi.fn();
  const { rerender } = render(
    <BottomSheet expanded={false} onExpandedChange={onExpandedChange} toggleLabel="Details">
      <span>peek</span>
    </BottomSheet>,
  );
  const grip = screen.getByRole('button', { name: 'Details' });
  expect(grip).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(grip);
  expect(onExpandedChange).toHaveBeenCalledWith(true);
  rerender(
    <BottomSheet expanded onExpandedChange={onExpandedChange} toggleLabel="Details">
      <span>peek</span>
    </BottomSheet>,
  );
  expect(grip).toHaveAttribute('aria-expanded', 'true');
});
