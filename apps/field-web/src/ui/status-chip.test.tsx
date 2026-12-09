import { render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { IconGlyph } from './icon';
import { StatusChip, type StatusTone } from './status-chip';
import styles from './status-chip.module.css';

const TONES: Array<{ tone: StatusTone; expectedClass?: string }> = [
  { tone: 'ok', expectedClass: styles.ok },
  { tone: 'warn', expectedClass: styles.warn },
  { tone: 'critical', expectedClass: styles.critical },
  { tone: 'neutral' },
];

describe('StatusChip', () => {
  test('renders label and value text', () => {
    render(<StatusChip label="GPS" value="8 m" />);
    expect(screen.getByText('GPS')).toBeInTheDocument();
    expect(screen.getByText('8 m')).toBeInTheDocument();
  });

  test.each(TONES)(
    'applies the $tone tone styling and custom className',
    ({ tone, expectedClass }) => {
      const { container } = render(
        <StatusChip label="Link" value="Sent" tone={tone} className="extra-chip" />,
      );

      expect(container).toContainHTML(String(styles.chip));
      expect(container).toContainHTML('extra-chip');
      if (expectedClass) {
        expect(container).toContainHTML(expectedClass);
      }
    },
  );

  test('renders optional decorative icon at 18px', () => {
    const glyphSpy = vi.fn<(props: unknown) => void>();
    const TestIcon: IconGlyph = (props) => {
      glyphSpy(props);
      return null;
    };

    render(<StatusChip label="GPS" value="Good" tone="ok" icon={TestIcon} />);

    expect(glyphSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        'aria-hidden': true,
        size: 18,
      }),
    );
  });

  test('renders a live indicator dot only when live is true', () => {
    const { container, rerender } = render(<StatusChip label="Scan" value="Paused" live={false} />);
    expect(screen.getByText('Paused')).toHaveClass(String(styles.value));
    expect(container).not.toContainHTML(String(styles.dot));

    rerender(<StatusChip label="Scan" value="Scanning" tone="ok" live />);
    expect(screen.getByText('Scanning')).toHaveClass(String(styles.value));
    expect(container).toContainHTML(String(styles.dot));
  });
});
