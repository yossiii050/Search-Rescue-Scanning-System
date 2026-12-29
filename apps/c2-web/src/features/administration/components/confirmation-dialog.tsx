import { useTranslation } from 'react-i18next';
import { Dialog } from '../../../shared/ui';
import styles from './administration.module.css';

export interface ConfirmationDialogProps {
  title: string;
  body: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Accessible confirmation dialog for destructive administrative actions (S4-14 AC 3). */
export function ConfirmationDialog({
  title,
  body,
  confirmLabel,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmationDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open
      busy={busy}
      title={title}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <p className={styles.muted}>{body}</p>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.dangerButton}
          aria-busy={busy}
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={onCancel}>
          {t('administration:confirm.cancel')}
        </button>
      </div>
    </Dialog>
  );
}
