import { useEffect, useRef, type ReactNode } from 'react';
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
  const sheetRef = useRef<HTMLElement>(null);

  // Floating controls (SOS, report a finding) sit above the dock, whatever its current height is, so they
  // never cover its content: the dock publishes its height as `--sheet-size` on the document root.
  useEffect(() => {
    const element = sheetRef.current;
    if (!element) return undefined;
    const root = document.documentElement;
    const publish = () => root.style.setProperty('--sheet-size', `${element.offsetHeight}px`);
    publish();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--sheet-size');
    };
  }, []);

  return (
    <section ref={sheetRef} className={classes} data-expanded={expanded}>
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
