import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldCodeKey, TASK_OUTCOMES, type TaskOutcome } from '../../core';
import { useCore, useParticipation } from '../../core/react';
import { Button } from '../../ui';
import styles from './checkout.module.css';

/**
 * Check-out entry (S8-26, FR-317): a two-step confirm with the optional task outcome, then the
 * pending line until `check-out-confirmed` (FR-317 AC 4). Used from the field screen's sheet and
 * from the disconnected screen; renders nothing outside `participating`.
 */
export function CheckOutControls() {
  const { t } = useTranslation();
  const core = useCore();
  const participation = useParticipation();
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<TaskOutcome | null>(null);
  const [failed, setFailed] = useState(false);

  if (participation.phase !== 'participating') return null;
  const { view, checkOut } = participation;

  if (checkOut.status === 'pending') {
    return (
      <p className={styles.pending} role="status">
        {t('field-ui:field.checkOutPending')}
      </p>
    );
  }

  if (!confirming) {
    return (
      <Button variant="danger-ghost" onClick={() => setConfirming(true)}>
        {t('field-ui:field.checkOut')}
      </Button>
    );
  }

  const send = async () => {
    const result = await core.checkOut(outcome ?? undefined);
    setFailed(!result.ok);
  };

  return (
    <div className={styles.confirm}>
      <p className={styles.explain}>{t('field-ui:field.checkOutExplain')}</p>

      {view.assignment ? (
        <fieldset className={styles.outcome}>
          <legend className="kLabel">{t('field-ui:field.outcomeLabel')}</legend>
          <label className={styles.option}>
            <input
              type="radio"
              name="task-outcome"
              className={styles.radio}
              checked={outcome === null}
              onChange={() => setOutcome(null)}
            />
            <span className={styles.mark} aria-hidden="true" />
            {t('field-ui:field.outcomeNone')}
          </label>
          {TASK_OUTCOMES.map((value) => (
            <label key={value} className={styles.option}>
              <input
                type="radio"
                name="task-outcome"
                className={styles.radio}
                checked={outcome === value}
                onChange={() => setOutcome(value)}
              />
              <span className={styles.mark} aria-hidden="true" />
              {t(fieldCodeKey('taskOutcome', value))}
            </label>
          ))}
        </fieldset>
      ) : null}

      {failed ? (
        <p className={styles.error} role="alert">
          {t('field-ui:field.checkOutFailed')}
        </p>
      ) : null}
      <div className={styles.row}>
        <Button variant="danger" onClick={() => void send()}>
          {t('field-ui:field.checkOutConfirm')}
        </Button>
        <Button variant="quiet" onClick={() => setConfirming(false)}>
          {t('field-ui:field.checkOutCancel')}
        </Button>
      </div>
    </div>
  );
}
