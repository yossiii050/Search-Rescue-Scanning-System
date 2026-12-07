import type { ReactNode } from 'react';
import styles from './card.module.css';

/** Chamfered opaque panel (S8-20). `flush` drops the inner padding (for maps, lists). */
export function Card({
  children,
  flush = false,
  className,
}: {
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  const classes = [styles.card, flush ? styles.flush : undefined, className]
    .filter(Boolean)
    .join(' ');
  return (
    <section className={classes}>
      <div className={styles.face}>{children}</div>
    </section>
  );
}
