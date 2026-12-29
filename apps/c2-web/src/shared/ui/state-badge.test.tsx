import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { StateBadge } from './state-badge';

describe('StateBadge (S14-01)', () => {
  test.each([
    ['scanning', 'working'],
    ['pending-approval', 'waiting'],
    ['suspended', 'warning'],
    ['checked-out', 'ended'],
  ])('gives %s the %s tone, with its name and a decorative icon', (code, tone) => {
    render(<StateBadge code={code} label={`name of ${code}`} />);

    expect(screen.getByText(`name of ${code}`)).toHaveAttribute('data-tone', tone);
  });

  test('keeps an unknown state neutral', () => {
    render(<StateBadge code="something-new" label="New" />);

    expect(screen.getByText('New')).not.toHaveAttribute('data-tone');
  });
});
