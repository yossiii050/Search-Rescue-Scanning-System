import { Icon } from './icon';
import styles from './role-badge.module.css';
import { Tooltip } from './tooltip';

export type RoleName = 'commander' | 'leader' | 'medic' | 'armed';

export interface RoleBadgeProps {
  role: RoleName;
  /** Translated name: the accessible name and the tooltip (color is never the only cue). */
  label: string;
  /** Keyboard focus shows the tooltip; leave off inside a button or a link (no nested focusables). */
  focusable?: boolean;
}

/** A small role glyph next to a name (list, card, details): its own shape and color per role (design §4.3). */
export function RoleBadge({ role, label, focusable = false }: RoleBadgeProps) {
  return (
    <Tooltip content={label}>
      <span
        className={`${styles.badge} ${styles[role]}`}
        role="img"
        aria-label={label}
        // Focusable only where it is not inside a button or link: keyboard focus shows the tooltip.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={focusable ? 0 : undefined}
      >
        <Icon name={role} size={16} />
      </span>
    </Tooltip>
  );
}
