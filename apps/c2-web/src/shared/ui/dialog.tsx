import * as RadixDialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import styles from './dialog.module.css';

export interface DialogProps {
  open: boolean;
  /** Called when the user asks to close (Escape, overlay click, close action). */
  onOpenChange: (open: boolean) => void;
  /** Translated title: names the dialog. */
  title: string;
  /** Translated description; optional. */
  description?: string;
  /** While true Escape and outside clicks do nothing (for example while a command is running). */
  busy?: boolean;
  children: ReactNode;
}

/** Modal dialog on Radix: focus trap, Escape, `aria-modal`, return focus. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  busy = false,
  children,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={styles.overlay} />
        <RadixDialog.Content
          className={styles.content}
          // No description: tell Radix explicitly, otherwise it warns about a missing one.
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <RadixDialog.Title className={styles.title}>{title}</RadixDialog.Title>
          {description ? (
            <RadixDialog.Description className={styles.description}>
              {description}
            </RadixDialog.Description>
          ) : null}
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
