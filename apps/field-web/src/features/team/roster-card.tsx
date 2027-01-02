import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldCodeKey, type RosterMember } from '../../core';
import { useCore, useParticipation } from '../../core/react';
import { OutcomeReport } from '../assignment';
import { Button, Card, Icon, IconAlertTriangle, PhoneLink } from '../../ui';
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
  // The member whose change is on its way, so that only that button shows it.
  const [sending, setSending] = useState<string>();
  const saving = sending !== undefined;
  const [refused, setRefused] = useState(false);
  const participation = useParticipation();
  const assignment =
    participation.phase === 'participating' ? participation.view.assignment : undefined;
  // Only an accepted task of the whole team is distributed (FR-405).
  const taskId =
    assignment?.state === 'accepted' && assignment.assigneeKind === 'team'
      ? assignment.taskId
      : undefined;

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

  async function toggle(member: RosterMember) {
    setSending(member.participationId);
    setRefused(false);
    const result = await core.distributeTask(member.participationId, member.taskId !== taskId);
    setRefused(!result.ok);
    await load();
    setSending(undefined);
  }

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
                  {member.lowAccuracy ? ` · ${t('field-ui:team.roster.lowAccuracy')}` : ''}
                </p>
                {member.phone ? (
                  <PhoneLink
                    phone={member.phone}
                    label={t('field-ui:team.call', {
                      name: member.displayName,
                      phone: member.phone,
                    })}
                  />
                ) : null}
                {member.batteryCritical ? (
                  <p className={styles.distress}>
                    <Icon icon={IconAlertTriangle} size={16} />
                    {t('field-ui:team.roster.batteryCritical')}
                  </p>
                ) : null}
                {member.inDistress ? (
                  <p className={styles.distress}>
                    <Icon icon={IconAlertTriangle} size={16} />
                    {t('field-ui:team.roster.inDistress')}
                  </p>
                ) : null}
                <p className={styles.assignmentMeta}>
                  {member.position && member.positionTime
                    ? t('field-ui:team.roster.position', {
                        accuracy: Math.ceil(member.position.horizontalAccuracyM),
                        ago: formatAlertAgo(now - Date.parse(member.positionTime), t),
                      })
                    : t('field-ui:team.roster.noPosition')}
                </p>
                {member.assignment ? (
                  <OutcomeReport
                    key={member.assignment.assignmentId}
                    target={member.assignment}
                    label={t('field-ui:assignment.report.openFor', { name: member.displayName })}
                    onAnswered={() => void load()}
                  />
                ) : null}
                {taskId ? (
                  <>
                    <p className={styles.assignmentMeta}>
                      {member.taskId === taskId
                        ? t('field-ui:team.roster.onTask')
                        : t('field-ui:team.roster.offTask')}
                    </p>
                    <Button
                      variant="quiet"
                      disabled={saving}
                      aria-busy={sending === member.participationId}
                      onClick={() => void toggle(member)}
                    >
                      {member.taskId === taskId
                        ? t('field-ui:team.roster.remove', { name: member.displayName })
                        : t('field-ui:team.roster.add', { name: member.displayName })}
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {refused ? (
          <p className={styles.unavailableNote} role="status">
            {t('field-ui:team.roster.notSaved')}
          </p>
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
