import type { DeviceAdapters, LocationPermission, ValueSignal } from './device';
import { createWakeLock, type ScreenWakeLock, type WakeLockApi } from './wake-lock';

/**
 * The browser adapters behind the `readiness` store (field-web-direction.md §5): the Permissions API for location,
 * the Screen Wake Lock API, the display mode (installed to the Home Screen), the Battery Status API where it exists
 * (not on iOS: null, never a guess), and Web Audio for the two-tone test (a tap unlocks sound on iOS). Each adapter
 * reads its API when created and degrades to "unknown" / "unsupported" / null where the browser has none.
 */
export interface BrowserDevice extends DeviceAdapters {
  readonly wakeLock: ScreenWakeLock;
}

function signal<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const hasNavigator = () => typeof navigator !== 'undefined';

function locationPermission(): ValueSignal<LocationPermission> {
  const value = signal<LocationPermission>('unknown');
  const permissions = hasNavigator() ? navigator.permissions : undefined;
  if (permissions?.query) {
    permissions
      .query({ name: 'geolocation' })
      .then((status) => {
        const read = () =>
          value.set(
            status.state === 'granted' || status.state === 'denied' || status.state === 'prompt'
              ? status.state
              : 'unknown',
          );
        read();
        status.addEventListener('change', read);
      })
      .catch(() => undefined); // older Safari: stays unknown until the first fix or denial
  }
  return value;
}

function standalone(): ValueSignal<boolean> {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return signal(false);
  const query = window.matchMedia('(display-mode: standalone)');
  const iosStandalone = () =>
    hasNavigator() && (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const value = signal(query.matches || iosStandalone());
  query.addEventListener('change', () => value.set(query.matches || iosStandalone()));
  return value;
}

interface BatteryManagerLike extends EventTarget {
  readonly level: number;
  readonly charging: boolean;
}

function battery(): {
  level: ValueSignal<number | null>;
  charging: ValueSignal<boolean | null>;
} {
  const value = signal<number | null>(null);
  const charging = signal<boolean | null>(null);
  const getBattery = hasNavigator()
    ? (navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> }).getBattery
    : undefined;
  if (typeof getBattery === 'function') {
    getBattery
      .call(navigator)
      .then((manager) => {
        const read = () =>
          value.set(Number.isFinite(manager.level) ? Math.round(manager.level * 100) : null);
        const readCharging = () => charging.set(manager.charging === true);
        readCharging();
        read();
        manager.addEventListener('levelchange', read);
        manager.addEventListener('chargingchange', readCharging);
      })
      .catch(() => undefined);
  }
  return { level: value, charging };
}

type AudioContextClass = typeof AudioContext;

/**
 * The two-tone alert (field-web-direction.md §4.5): 880 Hz then 660 Hz, 150 ms each. The context is kept, so audio
 * stays unlocked for later alerts once a tap played it.
 */
function testTone(): () => Promise<boolean> {
  let context: AudioContext | null = null;
  return async () => {
    if (typeof window === 'undefined') return false;
    const Context: AudioContextClass | undefined =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: AudioContextClass }).webkitAudioContext;
    if (!Context) return false;
    try {
      context ??= new Context();
      if (context.state !== 'running') await context.resume();
      if (context.state !== 'running') return false;
      const start = context.currentTime;
      for (const [index, frequency] of [880, 660].entries()) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = frequency;
        gain.gain.value = 0.2;
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(start + index * 0.15);
        oscillator.stop(start + (index + 1) * 0.15);
      }
      return true;
    } catch {
      return false;
    }
  };
}

/** The device adapters of a real browser (the app's default core); in-memory fakes stay for tests. */
export function createBrowserDevice(): BrowserDevice {
  const wakeLockApi = hasNavigator()
    ? (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock
    : undefined;
  const power = battery();
  return {
    locationPermission: locationPermission(),
    wakeLock: createWakeLock(wakeLockApi),
    standalone: standalone(),
    battery: power.level,
    charging: power.charging,
    playTestTone: testTone(),
  };
}

/** `navigator.geolocation`, or null where the browser has none. */
export function browserGeolocation(): Pick<Geolocation, 'watchPosition' | 'clearWatch'> | null {
  return hasNavigator() && 'geolocation' in navigator ? navigator.geolocation : null;
}
