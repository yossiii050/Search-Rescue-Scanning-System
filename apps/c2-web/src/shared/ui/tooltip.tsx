import * as RadixTooltip from '@radix-ui/react-tooltip';
import type { ReactElement } from 'react';
import { documentDirection } from './direction';
import styles from './tooltip.module.css';

export interface TooltipProps {
  /** Translated text. */
  content: string;
  /** The element that triggers the tooltip; must accept a ref and props. */
  children: ReactElement;
  side?: 'top' | 'bottom' | 'start' | 'end';
}

/** Tooltip on hover and keyboard focus; it only repeats a name, never carries information alone. */
export function Tooltip({ content, children, side = 'top' }: TooltipProps) {
  // Radix sides are physical: `start` and `end` follow the document direction.
  const rtl = documentDirection() === 'rtl';
  const physical =
    side === 'start' ? (rtl ? 'right' : 'left') : side === 'end' ? (rtl ? 'left' : 'right') : side;
  return (
    <RadixTooltip.Provider delayDuration={400}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content className={styles.content} side={physical} sideOffset={6}>
            {content}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
