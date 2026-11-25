import { describe, expect, test } from 'vitest';
import { backoffDelayMs, MAX_BACKOFF_MS } from './backoff';

describe('backoffDelayMs (ICD-002 §1.1, D4, NFR-801)', () => {
  test('starts at 1 s, doubles each attempt, and caps at 30 s with zero jitter', () => {
    expect(backoffDelayMs(0, 0.5)).toBe(1_000);
    expect(backoffDelayMs(1, 0.5)).toBe(2_000);
    expect(backoffDelayMs(2, 0.5)).toBe(4_000);
    expect(backoffDelayMs(3, 0.5)).toBe(8_000);
    expect(backoffDelayMs(4, 0.5)).toBe(16_000);
    expect(backoffDelayMs(5, 0.5)).toBe(30_000);
    expect(backoffDelayMs(8, 0.5)).toBe(30_000);
  });

  test('applies ±20% jitter while never exceeding the 30 s cap', () => {
    expect(backoffDelayMs(0, 0)).toBe(800);
    expect(backoffDelayMs(0, 1)).toBe(1_200);
    expect(backoffDelayMs(3, 0)).toBe(6_400);
    expect(backoffDelayMs(3, 1)).toBe(9_600);
    expect(backoffDelayMs(5, 0)).toBe(24_000);
    expect(backoffDelayMs(5, 1)).toBe(MAX_BACKOFF_MS);
  });
});
