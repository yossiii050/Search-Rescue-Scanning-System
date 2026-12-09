import type { ReactNode } from 'react';
import styles from './figure.module.css';

/**
 * Big instrument figure (S8-20): label over a tabular condensed number (baseline B HUD).
 * The number is forced LTR so clock and coordinate strings read correctly in Hebrew.
 */
export function Figure({
  label,
  value,
  unit,
  size = 'large',
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  size?: 'large' | 'small';
  className?: string;
}) {
  const classes = [styles.figure, size === 'small' ? styles.small : undefined, className]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes}>
      <span className="kLabel">{label}</span>
      <span className={styles.value} dir="ltr">
        <span className="figNum">{value}</span>
        {unit ? <span className={styles.unit}>{unit}</span> : null}
      </span>
    </div>
  );
}
