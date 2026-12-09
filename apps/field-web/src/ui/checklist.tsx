import type { ReactNode } from 'react';
import { IconCheck, IconLoader2, IconMinus, IconX } from '@tabler/icons-react';
import { Icon, type IconGlyph } from './icon';
import styles from './checklist.module.css';

export type ChecklistItemState = 'pass' | 'fail' | 'checking' | 'unknown';

export type ChecklistItem = {
  id: string;
  /** Blocking items gate the primary action; warnings do not (FR-801). */
  kind: 'blocking' | 'warning';
  state: ChecklistItemState;
  icon: IconGlyph;
  name: ReactNode;
  /** One short line: what this is or how to fix it (localized by the caller). */
  description?: ReactNode;
  /** Small trailing figure, e.g. the battery percentage. */
  badge?: ReactNode;
  /** Localized name of the state icon, e.g. "passed" / "failed" (NFR-905: never color alone). */
  stateLabel: string;
  action?: ReactNode;
};

const STATE_ICON: Record<ChecklistItemState, IconGlyph> = {
  pass: IconCheck,
  fail: IconX,
  checking: IconLoader2,
  // `unknown`: the platform cannot tell (e.g. battery on iOS); never a fake value or a failure.
  unknown: IconMinus,
};

/** Readiness checklist (S8-20, FR-801): rows of icon + state + words, no color-only signals. */
export function Checklist({ items, className }: { items: ChecklistItem[]; className?: string }) {
  return (
    <ul className={[styles.list, className].filter(Boolean).join(' ')}>
      {items.map((item) => (
        <li
          key={item.id}
          className={[styles.item, styles[item.state], styles[item.kind]].filter(Boolean).join(' ')}
        >
          <span className={styles.state}>
            <Icon icon={STATE_ICON[item.state]} label={item.stateLabel} />
          </span>
          <Icon icon={item.icon} size={22} />
          <span className={styles.text}>
            <span className={styles.name}>{item.name}</span>
            {item.description ? (
              <span className={styles.description}>{item.description}</span>
            ) : null}
          </span>
          {item.badge !== undefined ? (
            <span className={`figNum ${styles.badge}`}>{item.badge}</span>
          ) : null}
          {item.action ? <span className={styles.action}>{item.action}</span> : null}
        </li>
      ))}
    </ul>
  );
}
