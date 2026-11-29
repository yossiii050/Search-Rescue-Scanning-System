import { useId, type ReactNode } from 'react';
import { GlassPanel } from './glass-panel';
import styles from './card.module.css';

export interface CardProps {
  title?: string;
  children: ReactNode;
  'aria-label'?: string;
}

/** A glass card with an optional heading: the unit of the side-panel views (design §3.2). */
export function Card({ title, children, ...rest }: CardProps) {
  const titleId = useId();
  return (
    <GlassPanel
      as="section"
      variant="strong"
      className={styles.card}
      {...(title ? { 'aria-labelledby': titleId } : {})}
      {...rest}
    >
      {title ? (
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
      ) : null}
      {children}
    </GlassPanel>
  );
}
