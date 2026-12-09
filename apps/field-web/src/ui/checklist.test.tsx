import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { Button } from './button';
import { Checklist, type ChecklistItem } from './checklist';
import type { IconGlyph } from './icon';
import styles from './checklist.module.css';

const DummyIcon: IconGlyph = () => null;

describe('Checklist', () => {
  test('renders items with accessible state labels across all states and kinds (FR-304, NFR-905)', () => {
    const onFix = vi.fn();
    const items: ChecklistItem[] = [
      {
        id: 'location',
        kind: 'blocking',
        state: 'pass',
        icon: DummyIcon,
        name: 'Location permission',
        description: 'Granted',
        stateLabel: 'passed',
      },
      {
        id: 'keep-open',
        kind: 'blocking',
        state: 'fail',
        icon: DummyIcon,
        name: 'Keep app open',
        description: 'Confirm before starting',
        stateLabel: 'failed',
        action: <Button onClick={onFix}>Confirm</Button>,
      },
      {
        id: 'gps',
        kind: 'warning',
        state: 'checking',
        icon: DummyIcon,
        name: 'GPS accuracy',
        badge: '18 m',
        stateLabel: 'checking',
      },
      {
        id: 'battery',
        kind: 'warning',
        state: 'unknown',
        icon: DummyIcon,
        name: 'Battery',
        description: 'Not available on this phone',
        stateLabel: 'unknown',
      },
    ];

    render(<Checklist items={items} className="custom-checklist" />);

    const list = screen.getByRole('list');
    expect(list).toHaveClass(String(styles.list), 'custom-checklist');

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveClass(String(styles.item), String(styles.pass), String(styles.blocking));
    expect(rows[1]).toHaveClass(String(styles.item), String(styles.fail), String(styles.blocking));
    expect(rows[2]).toHaveClass(
      String(styles.item),
      String(styles.checking),
      String(styles.warning),
    );
    expect(rows[3]).toHaveClass(
      String(styles.item),
      String(styles.unknown),
      String(styles.warning),
    );

    // Every state is announced via an accessible img label (never color alone).
    expect(screen.getByRole('img', { name: 'passed' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'failed' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'checking' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'unknown' })).toBeInTheDocument();

    expect(screen.getByText('Location permission')).toBeInTheDocument();
    expect(screen.getByText('Granted')).toBeInTheDocument();
    expect(screen.getByText('18 m')).toBeInTheDocument();
    expect(screen.getByText('Not available on this phone')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onFix).toHaveBeenCalledTimes(1);
  });

  test('renders an empty list cleanly when given no items', () => {
    render(<Checklist items={[]} />);
    expect(screen.getByRole('list')).toBeInTheDocument();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });
});
