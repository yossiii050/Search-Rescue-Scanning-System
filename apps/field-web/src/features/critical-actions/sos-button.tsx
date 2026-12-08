import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui';
import styles from './sos-button.module.css';

const HOLD_MS = 1500;
const RING_R = 52;
const RING_C = 2 * Math.PI * RING_R;
const HINT_MS = 2500;
const TICK_MS = 30;

/**
 * The SOS button (FR-806, FR-312): a big round button on its own, separate from the finding reports.
 * Press and hold 1.5 s: a ring fills around it while the hold runs and a line says what is happening,
 * so the user always sees whether the press counts. A short tap sends nothing and says why. Enter or
 * Space opens a two-step confirm instead, so the hold is never the only path (NFR-905).
 */
export function SosButton({ onSend, className }: { onSend: () => void; className?: string }) {
  const { t } = useTranslation();
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [tooShort, setTooShort] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const frame = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAt = useRef(0);
  const fired = useRef(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = () => {
    if (frame.current !== null) clearInterval(frame.current);
    frame.current = null;
  };
  useEffect(
    () => () => {
      stop();
      if (hintTimer.current !== null) clearTimeout(hintTimer.current);
    },
    [],
  );

  const start = () => {
    if (frame.current !== null) return;
    fired.current = false;
    startedAt.current = Date.now();
    setTooShort(false);
    setHolding(true);
    frame.current = setInterval(() => {
      const elapsed = Date.now() - startedAt.current;
      setProgress(Math.min(elapsed / HOLD_MS, 1));
      if (elapsed < HOLD_MS) return;
      fired.current = true;
      stop();
      setHolding(false);
      setProgress(0);
      // Haptics where the platform has them (iOS Safari has none, so the ring and the strip carry it).
      navigator.vibrate?.(200);
      onSend();
    }, TICK_MS);
  };

  const end = () => {
    if (!holding) return;
    stop();
    setHolding(false);
    setProgress(0);
    if (!fired.current) {
      setTooShort(true);
      if (hintTimer.current !== null) clearTimeout(hintTimer.current);
      hintTimer.current = setTimeout(() => setTooShort(false), HINT_MS);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    stop();
    setHolding(false);
    setProgress(0);
    setConfirm(true);
  };

  const line = holding
    ? t('field-ui:critical.sosHolding')
    : tooShort
      ? t('field-ui:critical.sosTooShort')
      : null;

  return (
    <>
      <div className={[styles.wrap, className].filter(Boolean).join(' ')}>
        {line ? (
          <p
            className={[styles.line, tooShort ? styles.lineWarn : ''].filter(Boolean).join(' ')}
            role="status"
          >
            {line}
          </p>
        ) : null}
        <div
          className={[styles.stage, holding ? styles.stageHolding : ''].filter(Boolean).join(' ')}
        >
          <svg className={styles.ring} viewBox="0 0 120 120" aria-hidden="true">
            <circle
              className={styles.track}
              cx="60"
              cy="60"
              r={RING_R}
              fill="none"
              strokeWidth="8"
            />
            <circle
              className={styles.fill}
              cx="60"
              cy="60"
              r={RING_R}
              fill="none"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={RING_C}
              strokeDashoffset={RING_C * (1 - progress)}
              transform="rotate(-90 60 60)"
            />
          </svg>
          <button
            type="button"
            className={styles.button}
            aria-label={t('field-ui:critical.sosLabel')}
            onPointerDown={start}
            onPointerUp={end}
            onPointerLeave={end}
            onPointerCancel={end}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={onKeyDown}
          >
            SOS
          </button>
        </div>
      </div>
      {confirm ? (
        <div className={styles.confirmOverlay}>
          <div
            className={styles.confirmPanel}
            role="dialog"
            aria-modal="true"
            aria-label={t('field-ui:critical.sosLabel')}
          >
            <p className={styles.confirmText}>{t('field-ui:critical.sosConfirm')}</p>
            <div className={styles.confirmRow}>
              <Button
                variant="danger"
                // eslint-disable-next-line jsx-a11y/no-autofocus -- the dialog replaces the control the user just activated
                autoFocus
                onClick={() => {
                  setConfirm(false);
                  onSend();
                }}
              >
                {t('field-ui:critical.confirmSend')}
              </Button>
              <Button onClick={() => setConfirm(false)}>
                {t('field-ui:critical.confirmCancel')}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
