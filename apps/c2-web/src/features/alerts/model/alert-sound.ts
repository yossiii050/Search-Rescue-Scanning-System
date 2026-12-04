import { useSyncExternalStore } from 'react';
import { createStore } from 'zustand/vanilla';

export const ALERT_MUTE_STORAGE_KEY = 'sar.c2.alerts.muted';
export const ALERT_SOUND_REPEAT_MS = 10_000;

interface AlertSoundState {
  readonly muted: boolean;
  readonly unlocked: boolean;
}

export function readAlertMuted(): boolean {
  try {
    return globalThis.localStorage?.getItem(ALERT_MUTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeAlertMuted(muted: boolean): void {
  try {
    globalThis.localStorage?.setItem(ALERT_MUTE_STORAGE_KEY, muted ? 'true' : 'false');
  } catch {
    // Storage may be unavailable in private browsing or restricted contexts.
  }
}

const soundStore = createStore<AlertSoundState>(() => ({
  muted: readAlertMuted(),
  unlocked: false,
}));

let sharedAudioContext: AudioContext | undefined;

type AudioContextCtor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextCtor | undefined {
  const g = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return g.AudioContext ?? g.webkitAudioContext;
}

function getOrCreateAudioContext(): AudioContext | undefined {
  if (sharedAudioContext) return sharedAudioContext;
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return undefined;
  try {
    sharedAudioContext = new Ctor();
    return sharedAudioContext;
  } catch {
    return undefined;
  }
}

/**
 * Synthesizes a short two-tone alarm with the Web Audio API (no external audio file,
 * ui-direction.md §3.9). Returns true if a tone was scheduled.
 */
export function playTwoToneAlarm(context?: AudioContext): boolean {
  const ctx = context ?? getOrCreateAudioContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    void ctx.resume().then(
      () => {
        if (ctx.state === 'running') {
          soundStore.setState({ unlocked: true });
        }
      },
      () => undefined,
    );
    return false;
  }
  if (ctx.state !== 'running') return false;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(660, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.setValueAtTime(0.18, now + 0.13);
    gain.gain.setValueAtTime(0.16, now + 0.15);
    gain.gain.linearRampToValueAtTime(0.001, now + 0.34);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.35);
    return true;
  } catch {
    return false;
  }
}

/** Unlocks the Web Audio context after a user gesture (ui-direction.md §3.9). */
export function unlockAlertAudio(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    soundStore.setState({ unlocked: true });
    return;
  }
  if (ctx.state === 'running') {
    soundStore.setState({ unlocked: true });
    return;
  }
  void ctx.resume().then(
    () => {
      if (ctx.state === 'running') {
        soundStore.setState({ unlocked: true });
      }
    },
    () => undefined,
  );
}

export function setAlertMuted(muted: boolean): void {
  writeAlertMuted(muted);
  soundStore.setState({ muted });
}

export function toggleAlertMuted(): void {
  setAlertMuted(!soundStore.getState().muted);
}

/** Resets in-memory audio state; intended for unit tests. */
export function resetAlertSoundForTest(): void {
  sharedAudioContext = undefined;
  soundStore.setState({ muted: readAlertMuted(), unlocked: false });
}

export function useAlertSoundState(): AlertSoundState {
  return useSyncExternalStore(soundStore.subscribe, soundStore.getState);
}
