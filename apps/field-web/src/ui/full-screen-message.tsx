import { useEffect, useId, useRef, type ReactNode } from 'react';
import { IconAlertTriangleFilled } from '@tabler/icons-react';
import { Button } from './button';
import { Icon } from './icon';
import styles from './full-screen-message.module.css';

/**
 * Critical takeover (S8-20, FR-805): opaque full-screen alert that stays until acknowledged.
 * Escape never closes it; focus starts on the acknowledge button and Tab stays inside.
 */
export function FullScreenMessage({
  title,
  children,
  tag,
  countLabel,
  metaLabel,
  ackLabel,
  onAcknowledge,
}: {
  title: ReactNode;
  children: ReactNode;
  /** Marking of the incident (FR-217): the takeover covers the screen's own tag. */
  tag?: ReactNode;
  /** Queue position, e.g. "1 / 2" (localized by the caller). */
  countLabel?: ReactNode;
  /** Secondary line, e.g. the received time (localized by the caller). */
  metaLabel?: ReactNode;
  ackLabel: ReactNode;
  onAcknowledge: () => void;
}) {
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const ackRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    ackRef.current?.focus();
    const root = rootRef.current;
    if (!root) return undefined;
    // Native listener (not a JSX prop): the dialog traps Tab and swallows Escape (FR-805).
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        // Acknowledge is the only way out (FR-805).
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = rootRef.current?.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    root.addEventListener('keydown', onKeyDown);
    return () => root.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      ref={rootRef}
      className={styles.takeover}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className={styles.frame}>
        <div className={styles.face}>
          <div className={styles.head}>
            <Icon icon={IconAlertTriangleFilled} size={28} />
            {countLabel ? (
              // Forced LTR: "1 / 2" must not flip to "2 / 1" in Hebrew.
              <span dir="ltr" className={`kLabel ${styles.count}`}>
                {countLabel}
              </span>
            ) : null}
          </div>
          {tag}
          <h1 id={titleId} className={styles.title}>
            {title}
          </h1>
          <div className={styles.body}>{children}</div>
          {metaLabel ? <div className={styles.meta}>{metaLabel}</div> : null}
          <Button ref={ackRef} variant="danger" className={styles.ack} onClick={onAcknowledge}>
            {ackLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
