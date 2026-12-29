import type { Team } from '@sar/contracts';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { describeCommandError, useOperationsClient } from '../../commands';
import { useIncidentResync, type Participant } from '../../incident-state';
import { canMoveOutOfTeam } from '../model/team-rules';
import styles from './teams.module.css';
import { Badge, StateBadge } from '../../../shared/ui';

const REMOVE_OPTION_VALUE = '__remove__';

/**
 * One member inside a team card (FR-315, FR-313, FR-311 AC 3). Shows state, trust level, leader
 * badge, and — when `canManage` is true — controls to move the member to another team or out of
 * the team (blocking removing scanning/paused Casual searchers with a clear explanation).
 */
export function TeamMemberRow({
  member,
  team,
  otherTeams,
  canManage,
}: {
  member: Participant;
  team: Team;
  otherTeams: readonly Team[];
  canManage: boolean;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const operations = useOperationsClient();
  const resync = useIncidentResync();
  const selectId = useId();

  const [destination, setDestination] = useState<string>(
    otherTeams[0]?.teamId ?? REMOVE_OPTION_VALUE,
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const summary = member.summary;
  if (!summary) return null;

  const isLeader = team.leaderParticipationId === member.participationId;
  const stateLabel = codeLabel(t, 'state', summary.state);
  const trustLabel = codeLabel(t, 'trustLevel', summary.trustLevel);
  const moveOutAllowed = canMoveOutOfTeam(member);

  const handleMove = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    const targetTeamId = destination === REMOVE_OPTION_VALUE ? null : destination;
    if (targetTeamId === null && !moveOutAllowed) {
      setErrorMessage(t('teams:actions.casualMoveOutBlocked'));
      return;
    }
    setErrorMessage(undefined);
    setSubmitting(true);
    try {
      await operations.changeParticipationTeam(member.participationId, {
        teamId: targetTeamId,
        expectedVersion: summary.version,
      });
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.isConflict) resync('operations');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <li className={styles.memberItem}>
      <div role="group" aria-label={summary.displayName}>
        <div className={styles.memberHeader}>
          <strong>
            <bdi>{summary.displayName}</bdi>
          </strong>
          <span className={styles.badges}>
            {isLeader ? <Badge>{t('teams:overview.leaderBadge')}</Badge> : null}
            <StateBadge code={summary.state} label={stateLabel} />
            <span className={styles.muted}>{trustLabel}</span>
          </span>
        </div>

        {canManage && operations ? (
          <form
            className={styles.moveForm}
            onSubmit={(event) => {
              void handleMove(event);
            }}
          >
            <label htmlFor={selectId} className={styles.label}>
              {t('teams:actions.moveMemberLabel', { name: summary.displayName })}
            </label>
            <select
              id={selectId}
              className={styles.select}
              value={destination}
              onChange={(event) => {
                setDestination(event.target.value);
                setErrorMessage(undefined);
              }}
            >
              {otherTeams.map((other) => (
                <option key={other.teamId} value={other.teamId}>
                  {other.name}
                </option>
              ))}
              <option value={REMOVE_OPTION_VALUE}>{t('teams:actions.moveOutOption')}</option>
            </select>
            <button
              type="submit"
              className={styles.secondaryButton}
              aria-busy={submitting}
              disabled={submitting}
            >
              {submitting ? t('teams:actions.saving') : t('teams:actions.moveButton')}
            </button>
          </form>
        ) : null}

        {errorMessage ? (
          <div role="alert" className={styles.alertError}>
            {errorMessage}
          </div>
        ) : null}
      </div>
    </li>
  );
}
