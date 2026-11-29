import styles from './badge.module.css';

export interface CountBadgeProps {
  count: number;
  /** Translated accessible name, for example "3 tasks waiting". */
  label: string;
}

/** A number on a rail item or tab; hidden when zero. Digits are tabular so they do not jitter. */
export function CountBadge({ count, label }: CountBadgeProps) {
  if (count <= 0) return null;
  return (
    <span className={styles.count} role="status" aria-label={label}>
      {count > 99 ? '99+' : count}
    </span>
  );
}
