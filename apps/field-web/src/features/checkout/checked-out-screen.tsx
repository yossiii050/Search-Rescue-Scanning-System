import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router';
import { fieldCodeKey } from '../../core';
import { useCore, useParticipation, useSession } from '../../core/react';
import {
  Button,
  Figure,
  formatDistance,
  formatScanTime,
  Icon,
  IconCheck,
  IconClockHour4,
} from '../../ui';
import { flowPath } from '../onboarding';
import styles from './checkout.module.css';

/**
 * The check-out summary (S8-26, FR-317): what the participation amounted to — scan time,
 * distance, outcome, and whether all data reached command. `Done` releases the phone back
 * to the incident list.
 */
export function CheckedOutScreen() {
  const { t, i18n } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();

  const target = flowPath(session, participation);
  if (target !== '/checked-out') return <Navigate to={target} replace />;
  if (participation.phase !== 'checked-out') return null;
  const { summary } = participation;
  const closed = summary.kind === 'request-closed';
  const cancelled = closed || summary.kind === 'request-cancelled';
  const distance = formatDistance(summary.distanceM);
  const confirmedAt = new Date(summary.confirmedAt).toLocaleTimeString(i18n.language, {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <main data-screen="checkedOut" className={styles.screen}>
      <header className={styles.head}>
        <Icon icon={IconCheck} size={28} className={styles.headIcon} />
        <h1 className={styles.title}>
          {cancelled ? t('field-ui:checkedOut.titleCancelled') : t('field-ui:checkedOut.title')}
        </h1>
        <p className={styles.muted}>
          {t('field-ui:checkedOut.confirmedAt', { time: confirmedAt })}
        </p>
      </header>

      {cancelled ? (
        <p className={styles.body} role="status">
          {closed
            ? t('field-ui:checkedOut.endedByCommand')
            : t('field-ui:checkedOut.cancelledBody')}
        </p>
      ) : (
        <>
          {summary.kind === 'ended-by-command' ? (
            <p className={styles.body} role="status">
              {t('field-ui:checkedOut.endedByCommand')}
            </p>
          ) : null}
          <p className={styles.body}>{t('field-ui:checkedOut.thanks')}</p>
          <div className={styles.figures}>
            <Figure
              label={t('field-ui:checkedOut.scanTime')}
              value={formatScanTime(summary.scanningMs)}
            />
            <Figure
              label={t('field-ui:checkedOut.distance')}
              value={distance.value}
              unit={distance.unit}
            />
          </div>
          {summary.taskOutcome ? (
            <p className={styles.outcomeLine}>
              <span className="kLabel">{t('field-ui:checkedOut.outcome')}</span>
              {t(fieldCodeKey('taskOutcome', summary.taskOutcome))}
            </p>
          ) : null}
          <p className={styles.dataLine} role="status">
            {summary.unsentReports === 0 ? (
              <>
                <Icon icon={IconCheck} size={18} />
                {t('field-ui:checkedOut.allDataSent')}
              </>
            ) : (
              <>
                <Icon icon={IconClockHour4} size={18} />
                {t('field-ui:checkedOut.unsent', { count: summary.unsentReports })}
              </>
            )}
          </p>
        </>
      )}

      <div className={styles.actions}>
        <Button variant="primary" onClick={() => core.finishCheckOut()}>
          {t('field-ui:checkedOut.finish')}
        </Button>
      </div>
    </main>
  );
}
