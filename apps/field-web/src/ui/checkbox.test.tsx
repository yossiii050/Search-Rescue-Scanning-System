import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { Checkbox } from './checkbox';

describe('Checkbox', () => {
  test('associates the label with the checkbox and toggles on click', () => {
    render(<Checkbox label="I understand the data notice" />);

    const box = screen.getByRole('checkbox', { name: 'I understand the data notice' });
    expect(box).not.toBeChecked();

    fireEvent.click(box);
    expect(box).toBeChecked();

    fireEvent.click(box);
    expect(box).not.toBeChecked();
  });

  test('respects explicit id, controlled checked state, onChange, and disabled', () => {
    const onChange = vi.fn();
    render(
      <Checkbox
        id="notice-box"
        label="Accept terms"
        checked
        disabled
        onChange={onChange}
        className="custom-checkbox"
      />,
    );

    const box = screen.getByRole('checkbox', { name: 'Accept terms' });
    expect(box).toHaveAttribute('id', 'notice-box');
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
  });

  test('assigns distinct generated ids when multiple checkboxes render without explicit ids', () => {
    render(
      <>
        <Checkbox label="First option" />
        <Checkbox label="Second option" />
      </>,
    );

    const first = screen.getByRole('checkbox', { name: 'First option' });
    const second = screen.getByRole('checkbox', { name: 'Second option' });
    expect(first.id).toBeTruthy();
    expect(second.id).toBeTruthy();
    expect(first.id).not.toBe(second.id);
  });
});
