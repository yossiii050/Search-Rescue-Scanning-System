import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALERT_MUTE_STORAGE_KEY,
  playTwoToneAlarm,
  readAlertMuted,
  resetAlertSoundForTest,
  setAlertMuted,
  toggleAlertMuted,
} from './alert-sound';

describe('alert-sound (S7-21 AC 5, ui-direction.md §3.9)', () => {
  afterEach(() => {
    globalThis.localStorage.clear();
    resetAlertSoundForTest();
  });

  it('persists mute preference in localStorage and toggles cleanly', () => {
    expect(readAlertMuted()).toBe(false);
    setAlertMuted(true);
    expect(globalThis.localStorage.getItem(ALERT_MUTE_STORAGE_KEY)).toBe('true');
    expect(readAlertMuted()).toBe(true);

    toggleAlertMuted();
    expect(globalThis.localStorage.getItem(ALERT_MUTE_STORAGE_KEY)).toBe('false');
    expect(readAlertMuted()).toBe(false);
  });

  it('synthesizes a two-tone Web Audio alarm when AudioContext is running', () => {
    const start = vi.fn();
    const stop = vi.fn();
    const setValueAtTime = vi.fn();
    const linearRampToValueAtTime = vi.fn();
    const connect = vi.fn();
    const fakeCtx = {
      state: 'running',
      currentTime: 0,
      destination: {},
      createOscillator: () => ({
        type: 'sine',
        frequency: { setValueAtTime },
        connect,
        start,
        stop,
      }),
      createGain: () => ({
        gain: { setValueAtTime, linearRampToValueAtTime },
        connect,
      }),
    } as unknown as AudioContext;

    expect(playTwoToneAlarm(fakeCtx)).toBe(true);
    expect(setValueAtTime).toHaveBeenCalledWith(880, 0);
    expect(setValueAtTime).toHaveBeenCalledWith(660, 0.14);
    expect(start).toHaveBeenCalledWith(0);
    expect(stop).toHaveBeenCalledWith(0.35);
  });
});
