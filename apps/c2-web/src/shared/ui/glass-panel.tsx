import type { ElementType, ReactNode } from 'react';
import styles from './glass-panel.module.css';

export interface GlassPanelProps {
  /** `strong` holds long text (event log, forms): more opaque (design §2.2). */
  variant?: 'normal' | 'strong';
  /** Fixed chrome (rail, panel, top bar, dock) blurs the map; cards, menus and tooltips do not (§2.3). */
  blur?: boolean;
  as?: ElementType;
  className?: string;
  children?: ReactNode;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  role?: string;
}

/** Translucent chrome over the map. The blur and opacity fall back through `data-glass="off"`. */
export function GlassPanel({
  variant = 'normal',
  blur = false,
  as: Tag = 'div',
  className,
  children,
  ...rest
}: GlassPanelProps) {
  const classes = [
    styles.panel,
    variant === 'strong' ? styles.strong : '',
    blur ? styles.blur : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <Tag className={classes} {...rest}>
      {children}
    </Tag>
  );
}
