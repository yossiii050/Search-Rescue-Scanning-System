import type { ReactNode } from 'react';
import styles from './empty-state.module.css';

export interface EmptyStateProps {
  children: ReactNode;
}

/**
 * The message of an empty list or a panel with nothing to show (design §3.2 empty states): muted text,
 * one place for the style. The text comes from the caller's translation.
 */
export function EmptyState({ children }: EmptyStateProps) {
  return <p className={styles.empty}>{children}</p>;
}
