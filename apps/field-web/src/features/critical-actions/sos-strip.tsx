import { useTranslation } from 'react-i18next';
import { useOutbox, useParticipation } from '../../core/react';
import { Icon, IconAlertTriangleFilled } from '../../ui';
import styles from './critical-actions.module.css';
import { criticalAllowed, formatTime, openEvents } from './shared';

/**
 * The persistent SOS strip (FR-807): shows while an `sos` event is unresolved, with its
 * delivery state and time. Hosts place it in their top notice area.
 */
export function SosStrip() {
  const { t, i18n } = useTranslation();
  const participation = useParticipation();
  const outbox = useOutbox();
  if (!criticalAllowed(participation)) return null;
  const sos = openEvents(outbox.events).find((event) => event.type === 'sos');
  if (!sos) return null;
  return (
    <p className={styles.strip} role="status">
      <Icon icon={IconAlertTriangleFilled} />
      {sos.delivery === 'delivered' && sos.deliveredAt
        ? t('field-ui:critical.strip.delivered', {
            time: formatTime(sos.deliveredAt, i18n.language),
          })
        : t('field-ui:critical.strip.sending')}
    </p>
  );
}
