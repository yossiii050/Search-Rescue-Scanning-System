import type { MouseEventHandler } from 'react';
import { Icon, type IconName } from './icon';
import styles from './icon-button.module.css';
import { Tooltip } from './tooltip';

export interface IconButtonProps {
  icon: IconName;
  /** Translated accessible name; also the tooltip text. */
  label: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** Toggle state; omitted for plain buttons. */
  pressed?: boolean;
  disabled?: boolean;
  mirrorInRtl?: boolean;
  tooltipSide?: 'top' | 'bottom' | 'start' | 'end';
}

/** A button with only an icon: always has an accessible name and a tooltip. */
export function IconButton({
  icon,
  label,
  onClick,
  pressed,
  disabled,
  mirrorInRtl,
  tooltipSide,
}: IconButtonProps) {
  return (
    <Tooltip content={label} {...(tooltipSide ? { side: tooltipSide } : {})}>
      <button
        type="button"
        className={styles.button}
        aria-label={label}
        {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
        disabled={disabled}
        onClick={onClick}
      >
        <Icon name={icon} {...(mirrorInRtl ? { mirrorInRtl } : {})} />
      </button>
    </Tooltip>
  );
}
