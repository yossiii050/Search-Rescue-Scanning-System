import { describe, expect, test } from 'vitest';
import {
  formatAgo,
  formatCount,
  formatElapsed,
  formatCoordinates,
  formatMetres,
  formatPercent,
} from './format';

describe('formatAgo', () => {
  test.each([
    [0, 'en', '0 sec. ago'],
    [5_400, 'en', '5 sec. ago'],
    [59_999, 'en', '59 sec. ago'],
    [60_000, 'en', '1 min. ago'],
    [185_000, 'en', '3 min. ago'],
    [2 * 3_600_000, 'en', '2 hr. ago'],
    [3 * 86_400_000, 'en', '3 days ago'],
  ])('%i ms in %s', (elapsed, language, expected) => {
    expect(formatAgo(elapsed, language)).toBe(expected);
  });

  test('a clock that runs behind shows 0 seconds, not a time in the future', () => {
    expect(formatAgo(-5_000, 'en')).toBe('0 sec. ago');
  });

  test('is in the language asked for', () => {
    expect(formatAgo(5_000, 'he')).toMatch(/5/);
    expect(formatAgo(5_000, 'he')).not.toBe(formatAgo(5_000, 'en'));
  });
});

describe('other formats', () => {
  test('percent from 0-100', () => {
    expect(formatPercent(74, 'en')).toBe('74%');
    expect(formatPercent(12.5, 'en', 1)).toBe('12.5%');
    expect(formatPercent(0, 'en', 1)).toBe('0.0%');
    expect(formatPercent(12.5, 'he', 1)).toContain('12.5');
    expect(formatPercent(12.5, 'he', 1)).toContain('%');
  });

  test('metres, rounded', () => {
    expect(formatMetres(6.6, 'en')).toBe('7 m');
  });

  test('coordinates in a fixed order and notation', () => {
    expect(formatCoordinates(31.0107, 34.9506)).toBe('31.01070, 34.95060');
  });
});

describe('formatElapsed', () => {
  test('shows h:mm:ss, hours beyond 24, and never a negative time', () => {
    expect(formatElapsed(0, 'en')).toBe('0:00:00');
    expect(formatElapsed(3_723_000, 'en')).toBe('1:02:03');
    expect(formatElapsed(30 * 3_600_000 + 5_000, 'he')).toBe('30:00:05');
    expect(formatElapsed(-5000, 'en')).toBe('0:00:00');
  });
});

describe('formatCount', () => {
  test('writes a whole number without grouping', () => {
    expect(formatCount(1234, 'en')).toBe('1234');
    expect(formatCount(0, 'he')).toBe('0');
  });
});
