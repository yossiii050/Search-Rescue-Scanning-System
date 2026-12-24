import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { IconGlyph } from './icon';
import { Toast, type ToastTone } from './toast';
import styles from './toast.module.css';

const TONES: Array<{ tone: ToastTone; expectedClass?: string }> = [
  { tone: 'neutral' },
  { tone: 'warn', expectedClass: styles.warn },
  { tone: 'critical', expectedClass: styles.critical },
];

describe('Toast', () => {
  test.each(TONES)(
    'renders message inside role="status" for $tone tone',
    ({ tone, expectedClass }) => {
      render(
        <Toast tone={tone} className="custom-toast">
          Position uploaded
        </Toast>,
      );

      const toast = screen.getByRole('status');
      expect(toast).toHaveTextContent('Position uploaded');
      expect(toast).toHaveClass(String(styles.toast), 'custom-toast');
      if (expectedClass) {
        expect(toast).toHaveClass(expectedClass);
      }
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    },
  );

  test('renders optional decorative icon when supplied', () => {
    const glyphSpy = vi.fn<(props: unknown) => void>();
    const TestIcon: IconGlyph = (props) => {
      glyphSpy(props);
      return null;
    };

    render(<Toast icon={TestIcon}>Connection restored</Toast>);

    expect(screen.getByRole('status')).toHaveTextContent('Connection restored');
    expect(glyphSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        'aria-hidden': true,
      }),
    );
  });

  test('renders dismiss button when onDismiss is provided and invokes callback on click', () => {
    const onDismiss = vi.fn();
    render(
      <Toast tone="warn" dismissLabel="Dismiss notice" onDismiss={onDismiss}>
        Offline buffer active
      </Toast>,
    );

    const dismiss = screen.getByRole('button', { name: 'Dismiss notice' });
    fireEvent.click(dismiss);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
