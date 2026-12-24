import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { Spinner } from './spinner';
import styles from './spinner.module.css';

describe('Spinner', () => {
  test('renders a decorative icon without exposing an accessible image role', () => {
    render(
      <div role="status">
        <Spinner />
        Loading incidents
      </div>,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Loading incidents');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  test('applies default size 24 and forwards custom size and className', () => {
    const { container, rerender } = render(<Spinner />);
    expect(container).toContainHTML('width="24"');
    expect(container).toContainHTML('height="24"');
    expect(container).toContainHTML('aria-hidden="true"');
    expect(container).toContainHTML(String(styles.spin));

    rerender(<Spinner size={36} className="large-spinner" />);
    expect(container).toContainHTML('width="36"');
    expect(container).toContainHTML('height="36"');
    expect(container).toContainHTML('large-spinner');
  });
});
