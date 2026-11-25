import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { systemClock, type Clock } from './clock';

const TICK_MS = 1000;

const NowContext = createContext<number | undefined>(undefined);

/**
 * One clock tick per second for everything that shows elapsed time (conventions §4 rule 5): no
 * component starts a timer of its own. The time source is injected, so tests move time by hand.
 */
export function NowProvider({
  clock = systemClock,
  children,
}: {
  clock?: Clock;
  children: ReactNode;
}) {
  const [now, setNow] = useState(() => clock.now());
  useEffect(() => {
    let cancel: (() => void) | undefined;
    const tick = () => {
      setNow(clock.now());
      cancel = clock.setTimeout(tick, TICK_MS);
    };
    cancel = clock.setTimeout(tick, TICK_MS);
    return () => cancel?.();
  }, [clock]);
  return <NowContext.Provider value={now}>{children}</NowContext.Provider>;
}

/** The current time in milliseconds, renewed once per second. */
export function useNow(): number {
  const now = useContext(NowContext);
  if (now === undefined) throw new Error('useNow needs a NowProvider');
  return now;
}
