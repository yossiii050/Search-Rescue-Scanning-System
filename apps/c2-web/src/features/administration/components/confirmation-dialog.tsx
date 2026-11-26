import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    globalThis.addEventListener('keydown', onKeyDown);
    return () => globalThis.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  return (
    <div className={styles.dialogBackdrop}>
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-confirm-title"
      >
        <h2 id="admin-confirm-title" className={styles.sectionTitle}>
          {title}
        </h2>
        <p className={styles.muted}>{body}</p>
        <div className={styles.actions}>
          <button type="button" className={styles.dangerButton} disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={busy}
            onClick={onCancel}
          >
            {t('administration:confirm.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
