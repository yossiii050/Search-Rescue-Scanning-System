/**
 * Device adapters behind the `readiness` store (field-web-direction.md §5, FR-304 as ADR-0026 adapts it): location
 * permission, screen wake lock, display mode (installed to the Home Screen), battery, and the two-tone test sound.
 * S8-02 shipped these in-memory fakes (tests); S8-03 adds the browser adapters behind the same interfaces
 * (`browser-device.ts`), which the app's default core uses.
 */

export type LocationPermission = 'unknown' | 'granted' | 'denied' | 'prompt';
export type WakeLockState = 'unsupported' | 'inactive' | 'active';

/** A value the platform reports and may change (permissions, wake lock, display mode, battery). */
export interface ValueSignal<T> {
  get(): T;
  /** Calls `listener` on every change; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

export interface DeviceAdapters {
  /** The Permissions API state for geolocation; `unknown` where the browser cannot tell before asking. */
  readonly locationPermission: ValueSignal<LocationPermission>;
  readonly wakeLock: ValueSignal<WakeLockState>;
  /** True when the app runs installed (`display-mode: standalone` or `navigator.standalone` on iOS). */
  readonly standalone: ValueSignal<boolean>;
  /** Battery percent (0–100), or null when the platform does not tell (iOS Safari). Never a guessed value. */
  readonly battery: ValueSignal<number | null>;
  /** Whether the battery is charging, or null when the platform does not tell. */
  readonly charging: ValueSignal<boolean | null>;
  /**
   * Plays the two-tone alert sound once. Called from a user gesture, so iOS unlocks audio for later alerts.
   * Resolves true when the sound played.
   */
  playTestTone(): Promise<boolean>;
}

interface SettableValue<T> extends ValueSignal<T> {
  set(value: T): void;
}

function createSettableValue<T>(initial: T): SettableValue<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** In-memory device for tests and desk demos: every value is settable; the test tone is a no-op that succeeds. */
export interface MemoryDevice extends DeviceAdapters {
  readonly locationPermission: SettableValue<LocationPermission>;
  readonly wakeLock: SettableValue<WakeLockState>;
  readonly standalone: SettableValue<boolean>;
  readonly battery: SettableValue<number | null>;
  readonly charging: SettableValue<boolean | null>;
  /** What the next `playTestTone()` resolves to (default true). */
  toneResult: boolean;
  /** How often the test tone was played. */
  readonly tonesPlayed: number;
}

export function createMemoryDevice(
  initial: {
    locationPermission?: LocationPermission;
    wakeLock?: WakeLockState;
    standalone?: boolean;
    battery?: number | null;
    charging?: boolean | null;
  } = {},
): MemoryDevice {
  let tonesPlayed = 0;
  return {
    locationPermission: createSettableValue(initial.locationPermission ?? 'unknown'),
    wakeLock: createSettableValue(initial.wakeLock ?? 'unsupported'),
    standalone: createSettableValue(initial.standalone ?? false),
    battery: createSettableValue(initial.battery ?? null),
    charging: createSettableValue(initial.charging ?? null),
    toneResult: true,
    get tonesPlayed() {
      return tonesPlayed;
    },
    playTestTone() {
      tonesPlayed += 1;
      return Promise.resolve(this.toneResult);
    },
  };
}
