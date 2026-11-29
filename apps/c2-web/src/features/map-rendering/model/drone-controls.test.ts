import { describe, expect, test } from 'vitest';
import { DRONE_ZOOM_MAX, keyAction, modeCamera } from './drone-controls';

describe('simulated drone keyboard control (S6U-16 follow-up)', () => {
  test('arrows pan; with Shift they rotate (left and right) or tilt (up and down)', () => {
    expect(keyAction('ArrowLeft', false)).toMatchObject({ type: 'pan', dx: -60, dy: 0 });
    expect(keyAction('ArrowDown', false)).toMatchObject({ type: 'pan', dx: 0, dy: 60 });
    expect(keyAction('ArrowRight', true)).toEqual({ type: 'rotate', degrees: 15 });
    expect(keyAction('ArrowUp', true)).toEqual({ type: 'tilt', degrees: 5 });
  });

  test('+ and = zoom in, - zooms out, 0 resets, other keys do nothing', () => {
    expect(keyAction('+', false)).toEqual({ type: 'zoom', delta: 0.5 });
    expect(keyAction('=', false)).toEqual({ type: 'zoom', delta: 0.5 });
    expect(keyAction('-', false)).toEqual({ type: 'zoom', delta: -0.5 });
    expect(keyAction('0', false)).toEqual({ type: 'reset' });
    expect(keyAction('a', false)).toBeUndefined();
  });

  test('street level is closer and lower than the overview, kept in range', () => {
    expect(modeCamera('overview', 15)).toEqual({ zoom: 15, pitch: 75 });
    expect(modeCamera('street', 15)).toEqual({ zoom: 17, pitch: 80 });
    expect(modeCamera('street', 17.5).zoom).toBe(DRONE_ZOOM_MAX);
  });
});
