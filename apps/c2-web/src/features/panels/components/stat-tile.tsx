import { Icon, type IconName } from '../../../shared/ui';
import styles from './stat-tile.module.css';

export interface StatTileProps {
  readonly label: string;
  readonly value: string;
  /** Marks a tile that needs attention: a colour and an icon, never the colour alone. */
  readonly tone?: 'critical' | 'warning' | undefined;
  /** Opens the view behind the figure; the whole tile is the target. `name` is its accessible name. */
  readonly open?: { readonly name: string; readonly onClick: () => void } | undefined;
}

const TONE_ICON = {
  critical: 'alert-octagon',
  warning: 'alert-triangle',
} as const satisfies Record<string, IconName>;

/** One figure of a definition list, as a tile. */
export function StatTile({ label, value, tone, open }: StatTileProps) {
  return (
    <div className={tone ? `${styles.tile} ${styles[tone]}` : styles.tile}>
      <dt className={styles.label}>
        {tone ? <Icon name={TONE_ICON[tone]} size={16} /> : null}
        <span>{label}</span>
      </dt>
      <dd className={styles.value}>
        {open ? (
          <button
            type="button"
            className={styles.open}
            aria-label={open.name}
            onClick={open.onClick}
          >
            {value}
          </button>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}
