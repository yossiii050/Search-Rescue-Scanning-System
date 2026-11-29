import * as RadixToolbar from '@radix-ui/react-toolbar';
import type { ReactNode } from 'react';
import { documentDirection } from './direction';
import styles from './toolbar.module.css';

export interface ToolbarProps {
  /** Translated name of the toolbar. */
  label: string;
  orientation?: 'horizontal' | 'vertical';
  children: ReactNode;
}

/** Roving focus: arrow keys move between items, Tab leaves the group. */
export function Toolbar({ label, orientation = 'horizontal', children }: ToolbarProps) {
  return (
    <RadixToolbar.Root
      className={styles.toolbar}
      aria-label={label}
      orientation={orientation}
      dir={documentDirection()}
    >
      {children}
    </RadixToolbar.Root>
  );
}
