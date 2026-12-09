import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { Card } from './card';
import styles from './card.module.css';

describe('Card', () => {
  test('renders children inside a chamfered card section', () => {
    const { container } = render(
      <Card>
        <p>Sector B-12</p>
      </Card>,
    );

    expect(screen.getByText('Sector B-12')).toBeInTheDocument();
    expect(container).toContainHTML('<section');
    expect(container).toContainHTML(String(styles.card));
    expect(container).not.toContainHTML(String(styles.flush));
  });

  test('applies flush styling and custom className when requested', () => {
    const { container } = render(
      <Card flush className="custom-card">
        <span>List body</span>
      </Card>,
    );

    expect(screen.getByText('List body')).toBeInTheDocument();
    expect(container).toContainHTML(String(styles.card));
    expect(container).toContainHTML(String(styles.flush));
    expect(container).toContainHTML('custom-card');
  });
});
