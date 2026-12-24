import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { fieldCodeKey, teamAlertAgeMs } from '../../core';
import { useCore, useIsTeamLeader, useTeamAlerts } from '../../core/react';
import { Icon, IconAlertTriangleFilled } from '../../ui';
import { formatAlertAgo, useCoreNow } from './shared';
import styles from './team.module.css';

/**
 * Persistent red strip under the field status bar while any open `critical` team alert copy
 * exists (S9-12, spec §4.3, AC 4, ADR-0025 rule 13). Tapping opens Team alerts.
 * Never opens a takeover, never plays sound, and offers no acknowledge action.
 */
export function TeamAlertStrip() {
  const { t } = useTranslation();
  const core = useCore();
  const isLeader = useIsTeamLeader();
  const teamAlerts = useTeamAlerts();
  const navigate = useNavigate();
  const now = useCoreNow(core);

  if (!isLeader) return null;
  const latest = teamAlerts.openCritical[0];
  if (!latest) return null;

  const typeLabel = t(fieldCodeKey('alertType', latest.type));
  const agoLabel = formatAlertAgo(teamAlertAgeMs(latest, now), t);

  return (
    <button
      type="button"
      className={styles.strip}
      onClick={() => void navigate('/team/alerts', { state: { from: '/field' } })}
    >
      <Icon icon={IconAlertTriangleFilled} />
      <span>{t('field-ui:team.alerts.strip', { type: typeLabel, ago: agoLabel })}</span>
    </button>
  );
}
