import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldCodeKey, type RosterMember } from '../../core';
import { useCore } from '../../core/react';
import { Card, Icon, IconAlertTriangle } from '../../ui';
import { formatAlertAgo, useCoreNow } from './shared';
import styles from './team.module.css';

const REFRESH_MS = 10_000;

/**
 * The members of the led team with state, status, position accuracy and age (FR-316, NFR-401).
 * When the list cannot be read, the last one stays and says so; its ages keep growing.
 */
export function RosterCard() {
  const { t } = useTranslation();
  const core = useCore();
  const now = useCoreNow(core);
  const [members, setMembers] = useState<readonly RosterMember[]>();
  const [stale, setStale] = useState(false);

  const load = useCallback(async () => {
    const next = await core.getRoster();
    if (next) setMembers(next);
    setStale(!next);
  }, [core]);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [load]);

  return (
    <Card>
      <div className={styles.assignmentBody}>
        <h2 className={['kLabel', styles.sectionTitle].join(' ')}>
          {t('field-ui:team.roster.title')}
        </h2>
        {members && members.length === 0 ? (
          <p className={styles.emptyText}>{t('field-ui:team.roster.none')}</p>
        ) : null}
        {members && members.length > 0 ? (
          <ul className={styles.joinList}>
            {members.map((member) => (
              <li key={member.participationId} className={styles.joinRow}>
                <p className={styles.taskName} dir="auto">
                  {member.displayName}
                </p>
                <p className={styles.assignmentMeta}>
                  {t(fieldCodeKey('participationState', member.state))}
                  {member.commStatus !== 'ok'
                    ? ` · ${t(fieldCodeKey('commStatus', member.commStatus))}`
                    : ''}
                </p>
                {member.inDistress ? (
                  <p className={styles.distress}>
                    <Icon icon={IconAlertTriangle} size={16} />
                    {t('field-ui:team.roster.inDistress')}
                  </p>
                ) : null}
                <p className={styles.assignmentMeta}>
                  {member.position && member.positionTime
                    ? t('field-ui:team.roster.position', {
                        accuracy: Math.round(member.position.horizontalAccuracyM),
                        ago: formatAlertAgo(now - Date.parse(member.positionTime), t),
                      })
                    : t('field-ui:team.roster.noPosition')}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
        {stale ? (
          <p className={styles.unavailableNote} role="status">
            {t('field-ui:team.roster.unavailable')}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
