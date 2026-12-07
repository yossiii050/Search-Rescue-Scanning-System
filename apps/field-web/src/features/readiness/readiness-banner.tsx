import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCollection, useReadiness } from '../../core/react';
import { Button, IconAlertTriangle, Toast } from '../../ui';
import { readinessBlockers } from './checks';
import styles from './readiness-banner.module.css';

/**
 * Fix banner for a blocking readiness item that appears while already in the field
 * (FR-304 AC 5): one line naming the first blocker, with a way to the readiness screen.
 */
export function ReadinessBanner() {
  const { t } = useTranslation();
  const readiness = useReadiness();
  const collection = useCollection();
  const navigate = useNavigate();

  const blocker = readinessBlockers(readiness, collection)[0];
  if (!blocker) return null;

  return (
    <Toast tone="critical" icon={IconAlertTriangle}>
      <span className={styles.row}>
        {t('field-ui:readiness.banner', { item: t(`field-ui:readiness.${blocker.id}.name`) })}
        <Button variant="quiet" className={styles.fix} onClick={() => void navigate('/readiness')}>
          {t('field-ui:readiness.bannerFix')}
        </Button>
      </span>
    </Toast>
  );
}
