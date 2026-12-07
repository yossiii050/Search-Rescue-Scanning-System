import type { ReactNode } from 'react';
import { IconX } from '@tabler/icons-react';
import { Icon, type IconGlyph } from './icon';
import styles from './toast.module.css';

export type ToastTone = 'neutral' | 'warn' | 'critical';

const TONE_CLASS: Record<ToastTone, string | undefined> = {
  neutral: undefined,
  warn: styles.warn,
  critical: styles.critical,
};

/**
 * Toast slab (S8-20): announced politely via role="status" (FR-808). Tone always comes
 * with an icon from the caller so it is never color alone (NFR-905).
 */
export function Toast({
  children,
  tone = 'neutral',
  icon,
  dismissLabel,
  onDismiss,
  className,
}: {
  children: ReactNode;
  tone?: ToastTone;
  icon?: IconGlyph;
  /** Accessible name for the dismiss button; required when `onDismiss` is set. */
  dismissLabel?: string;
  onDismiss?: () => void;
  className?: string;
}) {
  const classes = [styles.toast, TONE_CLASS[tone], className].filter(Boolean).join(' ');
  return (
    <div role="status" className={classes}>
      <div className={styles.face}>
        {icon ? <Icon icon={icon} className={styles.icon} /> : null}
        <div className={styles.body}>{children}</div>
        {onDismiss ? (
          <button
            type="button"
            className={styles.dismiss}
            aria-label={dismissLabel}
            onClick={onDismiss}
          >
            <Icon icon={IconX} size={18} />
          </button>
        ) : null}
      </div>
    </div>
  );
}
