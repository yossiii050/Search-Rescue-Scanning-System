import { useTranslation } from 'react-i18next';
import { fieldCodeKey, teamAlertAgeMs, type OwnPosition, type TeamAlertCopy } from '../../core';
import { Card, Icon, IconCheck, IconClockHour4, IconMapPin } from '../../ui';
import {
  alertLevelIcon,
  alertLevelTone,
  formatAlertAgo,
  formatAlertPlace,
  type AlertLevelTone,
} from './shared';
import styles from './team.module.css';

const INNER_TONE_CLASS: Record<AlertLevelTone, string | undefined> = {
  critical: styles.toneCritical,
  warn: styles.toneWarn,
  neutral: styles.toneNeutral,
};

const LEVEL_CLASS: Record<AlertLevelTone, string | undefined> = {
  critical: styles.levelCritical,
  warn: styles.levelWarn,
  neutral: styles.levelNeutral,
};

/**
 * One read-only Team Leader alert copy row (S9-12, spec §4.3, ADR-0025 rule 13):
 * type, level (color + icon + text), "Team member" (OQ-175), time since raisedAt,
 * optional distance + direction, and state / C2 acknowledgement when applicable.
 * Carries no action buttons: acknowledgement belongs to C2.
 */
export function TeamAlertRow({
  copy,
  ownPosition,
  now,
  showState = false,
}: {
  copy: TeamAlertCopy;
  ownPosition: OwnPosition | null;
  now: number;
  showState?: boolean;
}) {
  const { t } = useTranslation();
  const tone = alertLevelTone(copy.level);
  const levelIcon = alertLevelIcon(copy.level);
  const typeLabel = t(fieldCodeKey('alertType', copy.type));
  const levelLabel = t(fieldCodeKey('alertLevel', copy.level));
  const agoLabel = formatAlertAgo(teamAlertAgeMs(copy, now), t);
  const placeLabel = formatAlertPlace(copy, ownPosition, t);
  const innerClasses = [
    styles.alertInner,
    copy.isOpen ? INNER_TONE_CLASS[tone] : styles.alertResolved,
  ]
    .filter(Boolean)
    .join(' ');
  const levelClasses = [styles.levelBadge, LEVEL_CLASS[tone]].filter(Boolean).join(' ');

  return (
    <li>
      <Card>
        <div className={innerClasses}>
          <div className={styles.alertTop}>
            <p className={styles.alertType}>{typeLabel}</p>
            <span className={levelClasses}>
              <Icon icon={levelIcon} size={16} />
              {levelLabel}
            </span>
          </div>

          <div className={styles.metaRow}>
            <span>{t('field-ui:team.member')}</span>
            <span className={styles.metaItem}>
              <Icon icon={IconClockHour4} size={16} />
              {agoLabel}
            </span>
            {placeLabel ? (
              <span className={styles.metaItem}>
                <Icon icon={IconMapPin} size={16} />
                {placeLabel}
              </span>
            ) : null}
          </div>

          {showState || copy.isAcknowledged ? (
            <div className={styles.statusRow}>
              {showState ? (
                <span
                  className={[styles.stateTag, copy.isOpen ? styles.stateOpen : undefined]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {t(fieldCodeKey('alertState', copy.state))}
                </span>
              ) : null}
              {copy.isAcknowledged ? (
                <span className={styles.ackBadge}>
                  <Icon icon={IconCheck} size={16} />
                  {t('field-ui:team.alerts.acknowledgedByC2')}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>
    </li>
  );
}
