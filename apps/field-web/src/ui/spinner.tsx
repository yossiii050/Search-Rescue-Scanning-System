import { IconLoader2 } from '@tabler/icons-react';
import { Icon } from './icon';
import styles from './spinner.module.css';

/** Turning loader (S8-20): decorative; callers pair it with a visible text and role="status". */
export function Spinner({ size = 24, className }: { size?: number; className?: string }) {
  const classes = [styles.spin, className].filter(Boolean).join(' ');
  return <Icon icon={IconLoader2} size={size} className={classes} />;
}
