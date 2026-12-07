import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from './button';
import { Icon, type IconGlyph } from './icon';
import styles from './hold-to-confirm.module.css';

const HOLD_MS = 1500;
const TICK_MS = 50;
const RING_R = 15;
const RING_C = 2 * Math.PI * RING_R;

/**
 * Hold-to-confirm (S8-20, FR-806): press and hold 1.5 s to trigger. A short tap only shows
 * the hint. Keyboard and assistive tech get an equivalent two-step confirm (Enter/Space
 * opens Confirm/Cancel), so the hold is never the only path (NFR-905).
 */
export function HoldToConfirm({
  label,
  hint,
  confirmLabel,
  cancelLabel,
  icon,
  onConfirm,
  disabled = false,
  className,
}: {
  label: ReactNode;
  /** Shown under the label; highlighted after a too-short tap (localized by the caller). */
  hint: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel: ReactNode;
  icon?: IconGlyph;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const [progress, setProgress] = useState(0);
  const [showHint, setShowHint] = useState(false);
  const [confirmStep, setConfirmStep] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAt = useRef(0);
  const firedRef = useRef(false);
  const pointerDown = useRef(false);

  function stopTimer() {
    if (timer.current !== null) {
      clearInterval(timer.current);
      timer.current = null;
    }
  }

  useEffect(() => stopTimer, []);

  function startHold() {
    if (disabled || timer.current !== null) return;
    pointerDown.current = true;
    firedRef.current = false;
    startedAt.current = Date.now();
    setShowHint(false);
    setProgress(0);
    timer.current = setInterval(() => {
      const elapsed = Date.now() - startedAt.current;
      setProgress(Math.min(elapsed / HOLD_MS, 1));
      if (elapsed >= HOLD_MS && !firedRef.current) {
        firedRef.current = true;
        stopTimer();
        setProgress(0);
        onConfirm();
      }
    }, TICK_MS);
  }

  function endHold() {
    if (!pointerDown.current) return;
    pointerDown.current = false;
    const held = Date.now() - startedAt.current;
    stopTimer();
    setProgress(0);
    // A released early press does nothing but point at the hint (FR-806).
    if (!firedRef.current && held < HOLD_MS) setShowHint(true);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      // A hold in flight must not keep running behind the confirm step.
      pointerDown.current = false;
      stopTimer();
      setProgress(0);
      setConfirmStep(true);
    }
  }

  const holding = progress > 0;
  const hintClasses = [styles.hint, showHint ? styles.hintActive : undefined]
    .filter(Boolean)
    .join(' ');

  if (confirmStep) {
    return (
      <div className={[styles.root, className].filter(Boolean).join(' ')}>
        <span className={styles.label}>{label}</span>
        <div className={styles.confirmRow}>
          {/* eslint-disable-next-line jsx-a11y/no-autofocus -- the confirm step replaces the control the user just activated */}
          <Button variant="danger" autoFocus onClick={onConfirm} disabled={disabled}>
            {confirmLabel}
          </Button>
          <Button onClick={() => setConfirmStep(false)}>{cancelLabel}</Button>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      className={[styles.hold, holding ? styles.holding : undefined, className]
        .filter(Boolean)
        .join(' ')}
      disabled={disabled}
      onPointerDown={startHold}
      onPointerUp={endHold}
      onPointerLeave={endHold}
      onPointerCancel={endHold}
      onKeyDown={onKeyDown}
    >
      <span className={styles.face}>
        <svg className={styles.ring} width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
          <circle
            className={styles.ringTrack}
            cx="18"
            cy="18"
            r={RING_R}
            fill="none"
            strokeWidth="2.5"
          />
          <circle
            className={styles.ringFill}
            cx="18"
            cy="18"
            r={RING_R}
            fill="none"
            strokeWidth="2.5"
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C * (1 - progress)}
            transform="rotate(-90 18 18)"
          />
        </svg>
        {icon ? <Icon icon={icon} /> : null}
        <span className={styles.labels}>
          <span className={styles.label}>{label}</span>
          <span className={hintClasses}>{hint}</span>
        </span>
      </span>
    </button>
  );
}
