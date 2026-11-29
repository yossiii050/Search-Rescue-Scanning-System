import type { ButtonHTMLAttributes, Ref } from 'react';
import { Icon, type IconName } from './icon';
import styles from './icon-button.module.css';
import { Tooltip } from './tooltip';

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label' | 'type'> {
  icon: IconName;
  /** Translated accessible name; also the tooltip text. */
  label: string;
  /** Toggle state; omitted for plain buttons. */
  pressed?: boolean;
  mirrorInRtl?: boolean;
  tooltipSide?: 'top' | 'bottom' | 'start' | 'end';
  /** Forwarded to the button, so a Radix trigger (`asChild`) can attach to it. */
  ref?: Ref<HTMLButtonElement>;
}

/** A button with only an icon: always has an accessible name and a tooltip. */
export function IconButton({
  icon,
  label,
  pressed,
  mirrorInRtl,
  tooltipSide,
  className,
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip content={label} {...(tooltipSide ? { side: tooltipSide } : {})}>
      <button
        {...rest}
        type="button"
        className={className ? `${styles.button} ${className}` : styles.button}
        aria-label={label}
        {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      >
        <Icon name={icon} {...(mirrorInRtl ? { mirrorInRtl } : {})} />
      </button>
    </Tooltip>
  );
}
