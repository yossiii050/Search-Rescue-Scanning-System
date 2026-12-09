import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { Button, type ButtonVariant } from './button';
import type { IconGlyph } from './icon';
import styles from './button.module.css';

const VARIANTS: Array<{ variant: ButtonVariant; expectedClass?: string }> = [
  { variant: 'primary', expectedClass: styles.primary },
  { variant: 'secondary' },
  { variant: 'danger', expectedClass: styles.danger },
  { variant: 'danger-ghost', expectedClass: styles.dangerGhost },
  { variant: 'quiet', expectedClass: styles.quiet },
];

describe('Button', () => {
  test('renders label, defaults to type="button", and fires onClick', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Start scan</Button>);

    const button = screen.getByRole('button', { name: 'Start scan' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass(String(styles.button));

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('does not fire onClick when disabled', () => {
    const onClick = vi.fn();
    render(
      <Button variant="primary" disabled onClick={onClick}>
        Continue
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Continue' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  test.each(VARIANTS)('supports the $variant variant', ({ variant, expectedClass }) => {
    render(
      <Button variant={variant} className="custom-btn" type="submit" aria-pressed={true}>
        Action
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Action' });
    expect(button).toHaveClass(String(styles.button), 'custom-btn');
    if (expectedClass) {
      expect(button).toHaveClass(expectedClass);
    }
    expect(button).toHaveAttribute('type', 'submit');
    expect(button).toHaveAttribute('aria-pressed', 'true');
  });

  test('renders an optional decorative icon alongside the label', () => {
    const glyphSpy = vi.fn<(props: unknown) => void>();
    const TestIcon: IconGlyph = (props) => {
      glyphSpy(props);
      return null;
    };

    render(<Button icon={TestIcon}>Broadcast</Button>);

    expect(screen.getByRole('button', { name: 'Broadcast' })).toBeInTheDocument();
    expect(glyphSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        'aria-hidden': true,
        size: 20,
      }),
    );
  });
});
