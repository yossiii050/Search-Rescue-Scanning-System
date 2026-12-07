import type { ReactNode } from 'react';
import { Icon, type IconGlyph } from './icon';
import styles from './status-chip.module.css';

export type StatusTone = 'ok' | 'warn' | 'critical' | 'neutral';

const TONE_CLASS: Record<StatusTone, string | undefined> = {
  ok: styles.ok,
  warn: styles.warn,
  critical: styles.critical,
  neutral: undefined,
};

/**
 * Instrument readout (S8-20): kLabel over a value, with an optional live dot or icon.
 * Callers must pair tone with an icon or wording — never color alone (NFR-905).
 */
export function StatusChip({
  label,
  value,
  tone = 'neutral',
  icon,
  live = false,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  tone?: StatusTone;
  icon?: IconGlyph;
  live?: boolean;
  className?: string;
}) {
  const classes = [styles.chip, TONE_CLASS[tone], className].filter(Boolean).join(' ');
  return (
    <div className={classes}>
      <span className="kLabel">{label}</span>
      <span className={styles.value}>
        {live ? <span className={styles.dot} aria-hidden="true" /> : null}
        {icon ? <Icon icon={icon} size={18} /> : null}
        {value}
      </span>
    </div>
  );
}
