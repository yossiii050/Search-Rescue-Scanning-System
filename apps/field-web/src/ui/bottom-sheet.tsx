import type { ReactNode } from 'react';
import styles from './bottom-sheet.module.css';

/**
 * Bottom instrument dock (S8-20): glass over the map, chamfered top leading corner.
 * `children` stays visible; `expandedContent` slides open under the grip (FR-803 peek/expand).
 */
export function BottomSheet({
  expanded,
  onExpandedChange,
  toggleLabel,
  children,
  expandedContent,
  className,
}: {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Accessible name for the grip toggle (localized by the caller). */
  toggleLabel: string;
  children: ReactNode;
  expandedContent?: ReactNode;
  className?: string;
}) {
  const classes = [styles.sheet, className].filter(Boolean).join(' ');
  return (
    <section className={classes} data-expanded={expanded}>
      <button
        type="button"
        className={styles.grip}
        aria-expanded={expanded}
        aria-label={toggleLabel}
        onClick={() => onExpandedChange(!expanded)}
      >
        <span className={styles.gripBar} aria-hidden="true" />
      </button>
      {children}
      <div className={styles.expandArea} data-expanded={expanded} inert={!expanded}>
        <div className={styles.expandInner}>{expandedContent}</div>
      </div>
    </section>
  );
}
