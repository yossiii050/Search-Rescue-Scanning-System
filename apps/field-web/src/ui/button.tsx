import type { ComponentPropsWithRef } from 'react';
import { Icon, type IconGlyph } from './icon';
import styles from './button.module.css';

/** `primary` is the one lime action of a screen (56px); the rest are 48px (NFR-905, craft bar 4). */
export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'danger-ghost' | 'quiet';

const VARIANT_CLASS: Record<ButtonVariant, string | undefined> = {
  primary: styles.primary,
  secondary: undefined,
  danger: styles.danger,
  'danger-ghost': styles.dangerGhost,
  quiet: styles.quiet,
};

/** Chamfered instrument button (S8-20). Text comes from the caller (an i18n key's value). */
export function Button({
  variant = 'secondary',
  icon,
  className,
  type = 'button',
  children,
  ...rest
}: ComponentPropsWithRef<'button'> & { variant?: ButtonVariant; icon?: IconGlyph }) {
  const classes = [styles.button, VARIANT_CLASS[variant], className].filter(Boolean).join(' ');
  return (
    <button type={type} className={classes} {...rest}>
      <span className={styles.face}>
        {icon ? <Icon icon={icon} /> : null}
        {children}
      </span>
    </button>
  );
}
