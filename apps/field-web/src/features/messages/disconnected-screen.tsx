import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router';
import { fieldCodeKey } from '../../core';
import { useCollection, useParticipation, useSession } from '../../core/react';
import { Icon, IconAlertTriangle, IconRadar2 } from '../../ui';
import { CheckOutControls } from '../checkout';
import { CriticalActions, SosStrip } from '../critical-actions';
import { flowPath } from '../onboarding';
import { formatClock } from './shared';
import styles from './messages.module.css';

/**
 * The disconnected / removed / blocked screen (S8-26, FR-1008 AC 3): the reason, when it
 * happened, that incident data is gone from the phone — and the two things that still work:
 * critical actions (FR-806 AC 2) and check-out.
 */
export function DisconnectedScreen() {
  const { t, i18n } = useTranslation();
  const session = useSession();
  const participation = useParticipation();
  const collection = useCollection();

  const target = flowPath(session, participation);
  if (target !== '/disconnected') return <Navigate to={target} replace />;
  if (participation.phase !== 'participating' || !participation.disconnect) return null;
  const disconnect = participation.disconnect;

  return (
    <main data-screen="disconnected" className={styles.screen}>
      <SosStrip />
      <header className={styles.head}>
        <Icon icon={IconAlertTriangle} size={28} className={styles.headIcon} />
        <h1 className={styles.title}>{t(fieldCodeKey('downlinkType', disconnect.type))}</h1>
        <p className={styles.muted}>
          {t('field-ui:disconnected.at', { time: formatClock(disconnect.at, i18n.language) })}
        </p>
      </header>

      <p className={styles.body}>{t(`field-ui:disconnected.body.${disconnect.type}`)}</p>
      <ul className={styles.notes}>
        <li>{t('field-ui:disconnected.dataRemoved')}</li>
        {collection.state === 'safety' ? (
          <li className={styles.safety}>
            <Icon icon={IconRadar2} size={18} />
            {t('field-ui:disconnected.safetyNote')}
          </li>
        ) : null}
        <li>{t('field-ui:disconnected.sosNote')}</li>
      </ul>

      <div className={styles.actions}>
        <CheckOutControls />
      </div>
      <CriticalActions />
    </main>
  );
}
