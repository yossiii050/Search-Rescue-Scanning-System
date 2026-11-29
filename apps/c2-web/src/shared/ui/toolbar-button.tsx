import * as RadixToolbar from '@radix-ui/react-toolbar';
import type { ReactNode, Ref } from 'react';
import styles from './toolbar.module.css';
import { Tooltip } from './tooltip';

export interface ToolbarButtonProps {
  /** Translated accessible name; also the tooltip text. */
  label: string;
  pressed?: boolean;
  onClick?: () => void;
  /** Reference to the button, for focus management (return focus after a panel closes). */
  buttonRef?: Ref<HTMLButtonElement>;
  tooltipSide?: 'top' | 'bottom' | 'start' | 'end';
  /** 40 px target for dense groups (map controls); the rail uses the 48 px default. */
  compact?: boolean;
  children: ReactNode;
}

export function ToolbarButton({
  label,
  pressed,
  onClick,
  buttonRef,
  tooltipSide = 'end',
  compact = false,
  children,
}: ToolbarButtonProps) {
  return (
    <Tooltip content={label} side={tooltipSide}>
      <RadixToolbar.Button
        ref={buttonRef}
        className={compact ? `${styles.item} ${styles.compact}` : styles.item}
        aria-label={label}
        {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
        onClick={onClick}
      >
        {children}
      </RadixToolbar.Button>
    </Tooltip>
  );
}
