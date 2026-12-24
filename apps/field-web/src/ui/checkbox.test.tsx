import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { Checkbox } from './checkbox';

describe('Checkbox', () => {
  test('associates the label with the checkbox and toggles on click', async () => {
    const user = userEvent.setup();
    render(<Checkbox label="I understand the data notice" />);

    const box = screen.getByRole('checkbox', { name: 'I understand the data notice' });
    expect(box).not.toBeChecked();

    await user.click(box);
    expect(box).toBeChecked();

    await user.click(box);
    expect(box).not.toBeChecked();
  });

  test('respects explicit id, controlled checked state, onChange, and disabled', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <Checkbox
        id="notice-box"
        label="Accept terms"
        checked={false}
        onChange={onChange}
        className="custom-checkbox"
      />,
    );

    const box = screen.getByRole('checkbox', { name: 'Accept terms' });
    expect(box).toHaveAttribute('id', 'notice-box');
    expect(box).not.toBeChecked();

    await user.click(box);
    expect(onChange).toHaveBeenCalledTimes(1);

    onChange.mockClear();
    rerender(
      <Checkbox
        id="notice-box"
        label="Accept terms"
        checked
        disabled
        onChange={onChange}
        className="custom-checkbox"
      />,
    );

    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    await user.click(box);
    expect(onChange).not.toHaveBeenCalled();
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
