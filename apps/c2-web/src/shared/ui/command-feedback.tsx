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

/** The live region of the announcement; it is always in the page so that screen readers hear the change. */
export function CommandFeedback({ message }: { message: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let cancel: CancelTimer | undefined;
    const listener = () => {
      setShown(true);
      cancel?.();
      cancel = systemClock.setTimeout(() => setShown(false), SHOWN_MS);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      cancel?.();
    };
  }, []);
  return (
    <div role="log" aria-label={message} className={styles.region}>
      {shown ? (
        <p className={styles.toast}>
          <Icon name="check" size={18} />
          {message}
        </p>
      ) : null}
    </div>
  );
}
