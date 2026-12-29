import { useEffect, useState } from 'react';
import { systemClock, type CancelTimer } from '../lib/clock';
import { Icon } from './icon';
import styles from './command-feedback.module.css';

const SHOWN_MS = 4_000;
const listeners = new Set<() => void>();

/** Tell the user that a command they gave was accepted by the server. */
export function announceCommandDone(): void {
  for (const listener of listeners) listener();
}

/**
 * The live region of the announcement; it is always in the page so that screen readers hear the change. The explicit
 * `aria-live` also keeps it from being hidden while a dialog is open.
 */
export function CommandFeedback({ message }: { message: string }) {
  // The number of the announcement on screen, 0 when none: a new one replaces the line, so it is heard again.
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let count = 0;
    let cancel: CancelTimer | undefined;
    const listener = () => {
      count += 1;
      setShown(count);
      cancel?.();
      cancel = systemClock.setTimeout(() => setShown(0), SHOWN_MS);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      cancel?.();
    };
  }, []);
  return (
    <div role="log" aria-live="polite" className={styles.region}>
      {shown > 0 ? (
        <p key={shown} className={styles.toast}>
          <Icon name="check" size={18} />
          {message}
        </p>
      ) : null}
    </div>
  );
}
