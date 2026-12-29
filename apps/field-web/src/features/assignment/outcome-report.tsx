import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldCodeKey, TASK_OUTCOMES, type TaskOutcome } from '../../core';
import { useCore, useSession } from '../../core/react';
import { Button } from '../../ui';
import styles from './assignment-answer.module.css';

interface OutcomeReportProps {
  readonly target: { readonly assignmentId: string; readonly taskVersion: number };
  /** The button that opens the form. */
  readonly label: string;
  /** Called after every attempt, so that a list the target came from is read again. */
  readonly onAnswered?: () => void;
}

/** Failures whose general text speaks of location data or of another state, so the report has its own. */
const OWN_FAILURES: Readonly<Record<string, 'notSent' | 'taskChanged'>> = {
  'network.unavailable': 'notSent',
  'server.unavailable': 'notSent',
  'rate.limited': 'notSent',
  'concurrency.version-conflict': 'taskChanged',
};

/** Report how an accepted task ended (FR-408); shown only to a caller with `tasks.respond`. */
export function OutcomeReport({ target, label, onAnswered }: OutcomeReportProps) {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const group = useId();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<TaskOutcome>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();

  const user = session.status === 'signed-in' || session.status === 'expired' ? session.user : null;
  if (!user?.capabilities.includes('tasks.respond')) return null;

  if (!open)
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );

  const needsReason = outcome !== undefined && outcome !== 'completed';
  const send = async () => {
    if (!outcome) return;
    setBusy(true);
    setFailed(undefined);
    const result = await core.reportOutcome(target, outcome, needsReason ? reason : undefined);
    setBusy(false);
    if (result.ok) setOpen(false);
    else setFailed(result.reasonCode);
    onAnswered?.();
  };

  return (
    <fieldset className={styles.answer}>
      <legend className="kLabel">{t('field-ui:assignment.report.legend')}</legend>
      {TASK_OUTCOMES.map((value) => (
        <label key={value} className={styles.choice}>
          <input
            type="radio"
            name={group}
            checked={outcome === value}
            onChange={() => setOutcome(value)}
          />
          {t(fieldCodeKey('taskOutcome', value))}
        </label>
      ))}
      {needsReason ? (
        <label className={styles.label}>
          {t('field-ui:assignment.report.reason')}
          <input
            className={styles.reason}
            value={reason}
            maxLength={1000}
            dir="auto"
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      ) : null}
      <div className={styles.buttons}>
        <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
          {t('field-ui:assignment.report.cancel')}
        </Button>
        <Button
          variant="primary"
          disabled={busy || !outcome || (needsReason && !reason.trim())}
          aria-busy={busy}
          onClick={() => void send()}
        >
          {t('field-ui:assignment.report.send')}
        </Button>
      </div>
      {failed ? (
        <p className={styles.error} role="alert">
          {OWN_FAILURES[failed]
            ? t(`field-ui:assignment.report.${OWN_FAILURES[failed]}`)
            : `${t('field-ui:assignment.report.failed')} ${t(fieldCodeKey('reasonCode', failed))}`}
        </p>
      ) : null}
    </fieldset>
  );
}
