import { useSyncExternalStore } from 'react';

/** Phone layout breakpoint; keep in step with the `@media (width <= 640px)` rules in the CSS. */
export const PHONE_QUERY = '(max-width: 640px)';

const subscribe = (onChange: () => void): (() => void) => {
  if (typeof globalThis.matchMedia !== 'function') return () => undefined;
  const list = globalThis.matchMedia(PHONE_QUERY);
  list.addEventListener('change', onChange);
  return () => {
    list.removeEventListener('change', onChange);
  };
};

const getSnapshot = (): boolean =>
  typeof globalThis.matchMedia === 'function' && globalThis.matchMedia(PHONE_QUERY).matches;

/** True on a phone-sized viewport: the incident chrome moves to the bottom edge there. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
