import * as RadixToolbar from '@radix-ui/react-toolbar';
import type { ReactNode } from 'react';
import styles from './toolbar.module.css';

export interface ToolbarButtonProps {
  /** Translated accessible name. */
  label: string;
  pressed?: boolean;
  onClick?: () => void;
  children: ReactNode;
}

export function ToolbarButton({ label, pressed, onClick, children }: ToolbarButtonProps) {
  return (
    <RadixToolbar.Button
      className={styles.item}
      aria-label={label}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      onClick={onClick}
    >
      {children}
    </RadixToolbar.Button>
  );
}
