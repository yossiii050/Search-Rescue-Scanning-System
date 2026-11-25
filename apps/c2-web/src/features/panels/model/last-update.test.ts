import { describe, expect, test } from 'vitest';
import { P1, position } from '../../../test/fixture-builders';
import { lastUpdateMs } from './last-update';

describe('lastUpdateMs', () => {
  test('is undefined until any data has arrived', () => {
    expect(lastUpdateMs({ participationId: P1 })).toBeUndefined();
    expect(lastUpdateMs({ participationId: P1, commStatus: 'ok' })).toBeUndefined();
  });

  test('uses the server receive time of the position', () => {
    const p = { ...position(P1, 31), receivedAt: '2026-11-25T08:15:31.500Z' };
    expect(lastUpdateMs({ participationId: P1, position: p })).toBe(
      Date.parse('2026-11-25T08:15:31.500Z'),
    );
  });

  test('uses the later of the position and the last data time of the status', () => {
    const p = { ...position(P1, 31), receivedAt: '2026-11-25T08:15:31.500Z' };
    expect(
      lastUpdateMs({
        participationId: P1,
        position: p,
        lastDataReceivedAt: '2026-11-25T08:20:00.000Z',
      }),
    ).toBe(Date.parse('2026-11-25T08:20:00.000Z'));
    expect(
      lastUpdateMs({
        participationId: P1,
        position: p,
        lastDataReceivedAt: '2026-11-25T08:00:00.000Z',
      }),
    ).toBe(Date.parse('2026-11-25T08:15:31.500Z'));
  });

  test('a time that cannot be read is ignored, not shown as a wrong number', () => {
    expect(lastUpdateMs({ participationId: P1, lastDataReceivedAt: 'not a time' })).toBeUndefined();
  });
});
