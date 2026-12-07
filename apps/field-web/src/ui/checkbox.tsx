import { useId, type ComponentPropsWithRef, type ReactNode } from 'react';
import styles from './checkbox.module.css';

/** Labelled checkbox row (S8-20): a full-height touch target (NFR-905) with the accent check. */
export function Checkbox({
  label,
  className,
  id,
  ...rest
}: Omit<ComponentPropsWithRef<'input'>, 'type'> & { label: ReactNode }) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const classes = [styles.row, className].filter(Boolean).join(' ');
  return (
    <label className={classes} htmlFor={inputId}>
      <input id={inputId} type="checkbox" className={styles.box} {...rest} />
      {label}
    </label>
  );
}
