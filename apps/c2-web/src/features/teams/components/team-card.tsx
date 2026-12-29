import type { Team } from '@sar/contracts';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatDateTime } from '../../../shared/lib/format';
import { describeCommandError, useOperationsClient } from '../../commands';
import {
  selectParticipantIds,
  selectParticipants,
  selectTaskIds,
  selectTasks,
  selectTeamIds,
  selectTeamMembers,
  selectTeams,
  useIncidentResync,
  useIncidentSelector,
} from '../../incident-state';
import {
  currentTaskForTeam,
  eligibleInviteesForTeam,
  eligibleLeadersForTeam,
  movableParticipantsIntoTeam,
} from '../model/team-rules';
import { TeamMemberRow } from './team-member-row';
import styles from './teams.module.css';
import { Badge, EmptyState } from '../../../shared/ui';

type ActiveForm = 'rename' | 'leader' | 'invite' | 'add-member' | undefined;

/**
 * Single team card displaying FR-315 overview (leader, leaderless warning, supervision mode,
 * current task, members with states, pending invitations) and capability-gated management actions
 * (rename, appoint/replace leader with explicit confirmation, invite, direct move in, supervise by C2).
 */
export function TeamCard({
  team,
  canManage,
  canInvite,
}: {
  team: Team;
  canManage: boolean;
  canInvite: boolean;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const operations = useOperationsClient();
  const resync = useIncidentResync();

  const teamHeadingId = useId();
  const renameInputId = useId();
  const leaderSelectId = useId();
  const inviteSelectId = useId();
  const addMemberSelectId = useId();

  const memberSelector = useMemo(() => selectTeamMembers(team.teamId), [team.teamId]);
  const members = useIncidentSelector(memberSelector);
  const participantIds = useIncidentSelector(selectParticipantIds);
  const participants = useIncidentSelector(selectParticipants);
  const teamIds = useIncidentSelector(selectTeamIds);
  const teams = useIncidentSelector(selectTeams);
  const taskIds = useIncidentSelector(selectTaskIds);
  const tasks = useIncidentSelector(selectTasks);

  const [activeForm, setActiveForm] = useState<ActiveForm>(undefined);
  const [nameInput, setNameInput] = useState(team.name);
  const [selectedLeaderId, setSelectedLeaderId] = useState('');
  const [confirmReplaceLeader, setConfirmReplaceLeader] = useState(false);
  const [selectedInviteeId, setSelectedInviteeId] = useState('');
  const [selectedAddMemberId, setSelectedAddMemberId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const otherTeams = useMemo(
    () =>
      teamIds
        .map((id) => teams[id])
        .filter((item): item is Team => item !== undefined && item.teamId !== team.teamId),
    [teamIds, teams, team.teamId],
  );
  const eligibleLeaders = useMemo(
    () => eligibleLeadersForTeam(participantIds, participants, team),
    [participantIds, participants, team],
  );
  const eligibleInvitees = useMemo(
    () => eligibleInviteesForTeam(participantIds, participants, team),
    [participantIds, participants, team],
  );
  const movableIn = useMemo(
    () => movableParticipantsIntoTeam(participantIds, participants, team),
    [participantIds, participants, team],
  );
  const currentTask = useMemo(
    () => currentTaskForTeam(team.teamId, tasks, taskIds),
    [team.teamId, tasks, taskIds],
  );

  const leaderName = team.leaderParticipationId
    ? (participants[team.leaderParticipationId]?.summary?.displayName ?? team.leaderParticipationId)
    : undefined;
  const isLeaderMissing = Boolean(team.leaderMissingSince);
  const showSuperviseByC2 =
    canManage &&
    Boolean(operations) &&
    team.supervisionMode !== 'c2' &&
    (!team.leaderParticipationId || isLeaderMissing);
  const supervisionLabel = codeLabel(t, 'supervisionMode', team.supervisionMode);

  const invitationItems = team.invitations.map((inv) => ({
    invitationId: inv.invitationId,
    displayName: participants[inv.participationId]?.summary?.displayName ?? inv.participationId,
    invitedAt: formatDateTime(inv.invitedAt, language),
  }));

  const runCommand = async (fn: () => Promise<unknown>, onSuccess?: () => void) => {
    setErrorMessage(undefined);
    setSubmitting(true);
    try {
      await fn();
      onSuccess?.();
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.isConflict) resync('operations');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    const trimmed = nameInput.trim();
    if (trimmed.length === 0 || trimmed.length > 60) {
      setErrorMessage(t('teams:create.nameRequired'));
      return;
    }
    void runCommand(
      () =>
        operations.editTeam(team.teamId, {
          name: trimmed,
          expectedVersion: team.version,
        }),
      () => setActiveForm(undefined),
    );
  };

  const effectiveLeaderId = selectedLeaderId || eligibleLeaders[0]?.participationId || '';
  const selectedLeaderName = effectiveLeaderId
    ? (participants[effectiveLeaderId]?.summary?.displayName ?? effectiveLeaderId)
    : '';

  const handleLeaderSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!operations || !effectiveLeaderId) return;
    // FR-309 AC 2: replacing an existing Team Leader requires an explicit confirmation step.
    if (team.leaderParticipationId && !confirmReplaceLeader) {
      setConfirmReplaceLeader(true);
      return;
    }
    void runCommand(
      () =>
        operations.appointTeamLeader(team.teamId, {
          participationId: effectiveLeaderId,
          ...(team.leaderParticipationId ? { replace: true } : {}),
          expectedVersion: team.version,
        }),
      () => {
        setActiveForm(undefined);
        setConfirmReplaceLeader(false);
        setSelectedLeaderId('');
      },
    );
  };

  const effectiveInviteeId = selectedInviteeId || eligibleInvitees[0]?.participationId || '';
  const handleInviteSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!operations || !effectiveInviteeId) return;
    void runCommand(
      () =>
        operations.inviteToTeam(team.teamId, {
          participationId: effectiveInviteeId,
          expectedVersion: team.version,
        }),
      () => {
        setActiveForm(undefined);
        setSelectedInviteeId('');
      },
    );
  };

  const effectiveAddMemberId = selectedAddMemberId || movableIn[0]?.participationId || '';
  const handleAddMemberSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!operations || !effectiveAddMemberId) return;
    const targetParticipant = participants[effectiveAddMemberId];
    const version = targetParticipant?.summary?.version;
    if (version === undefined) return;
    void runCommand(
      () =>
        operations.changeParticipationTeam(effectiveAddMemberId, {
          teamId: team.teamId,
          expectedVersion: version,
        }),
      () => {
        setActiveForm(undefined);
        setSelectedAddMemberId('');
      },
    );
  };

  const handleSuperviseByC2 = () => {
    if (!operations) return;
    void runCommand(() =>
      operations.editTeam(team.teamId, {
        supervisionMode: 'c2',
        expectedVersion: team.version,
      }),
    );
  };

  return (
    <li className={styles.card}>
      <article aria-labelledby={teamHeadingId}>
        <div className={styles.headerRow}>
          <h3 id={teamHeadingId} className={styles.teamName}>
            <bdi>{team.name}</bdi>
          </h3>
          <span className={styles.badges}>
            {isLeaderMissing ? (
              <span className={styles.warningBadge}>{t('teams:overview.leaderMissingBadge')}</span>
            ) : null}
            <Badge>{supervisionLabel}</Badge>
          </span>
        </div>

        <dl className={styles.metaList}>
          <dt>{t('teams:overview.leaderLabel')}</dt>
          <dd>
            <bdi>{leaderName ?? t('teams:overview.noLeader')}</bdi>
          </dd>
          <dt>{t('teams:overview.supervisionLabel')}</dt>
          <dd>{supervisionLabel}</dd>
          <dt>{t('teams:overview.currentTaskLabel')}</dt>
          <dd>
            <bdi>{currentTask ? currentTask.name : t('teams:overview.noTask')}</bdi>
          </dd>
        </dl>

        {errorMessage ? (
          <div role="alert" className={styles.alertError}>
            {errorMessage}
          </div>
        ) : null}

        {(canManage || canInvite) && operations ? (
          <div className={styles.actionsRow}>
            {canManage ? (
              <>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => {
                    setErrorMessage(undefined);
                    setNameInput(team.name);
                    setActiveForm((current) => (current === 'rename' ? undefined : 'rename'));
                  }}
                >
                  {t('teams:actions.rename')}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => {
                    setErrorMessage(undefined);
                    setConfirmReplaceLeader(false);
                    setSelectedLeaderId(eligibleLeaders[0]?.participationId ?? '');
                    setActiveForm((current) => (current === 'leader' ? undefined : 'leader'));
                  }}
                >
                  {team.leaderParticipationId
                    ? t('teams:actions.replaceLeader')
                    : t('teams:actions.appointLeader')}
                </button>
                {movableIn.length > 0 ? (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      setErrorMessage(undefined);
                      setSelectedAddMemberId(movableIn[0]?.participationId ?? '');
                      setActiveForm((current) =>
                        current === 'add-member' ? undefined : 'add-member',
                      );
                    }}
                  >
                    {t('teams:actions.addMember')}
                  </button>
                ) : null}
                {showSuperviseByC2 ? (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={submitting}
                    aria-busy={submitting}
                    onClick={handleSuperviseByC2}
                  >
                    {t('teams:actions.superviseByC2')}
                  </button>
                ) : null}
              </>
            ) : null}
            {canInvite ? (
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  setErrorMessage(undefined);
                  setSelectedInviteeId(eligibleInvitees[0]?.participationId ?? '');
                  setActiveForm((current) => (current === 'invite' ? undefined : 'invite'));
                }}
              >
                {t('teams:actions.invite')}
              </button>
            ) : null}
          </div>
        ) : null}

        {activeForm === 'rename' ? (
          <form className={styles.formBox} onSubmit={handleRenameSubmit}>
            <label htmlFor={renameInputId} className={styles.label}>
              {t('teams:actions.renameLabel')}
            </label>
            <input
              id={renameInputId}
              type="text"
              maxLength={60}
              className={styles.input}
              value={nameInput}
              onChange={(event) => {
                setNameInput(event.target.value);
              }}
            />
            <div className={styles.actionsRow}>
              <button
                type="submit"
                className={styles.primaryButton}
                aria-busy={submitting}
                disabled={submitting}
              >
                {submitting ? t('teams:actions.saving') : t('teams:actions.saveRename')}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setActiveForm(undefined)}
              >
                {t('teams:actions.cancel')}
              </button>
            </div>
          </form>
        ) : null}

        {activeForm === 'leader' ? (
          <form className={styles.formBox} onSubmit={handleLeaderSubmit}>
            {eligibleLeaders.length === 0 ? (
              <EmptyState>{t('teams:actions.noEligibleLeaders')}</EmptyState>
            ) : (
              <>
                <label htmlFor={leaderSelectId} className={styles.label}>
                  {t('teams:actions.leaderSelectLabel')}
                </label>
                <select
                  id={leaderSelectId}
                  className={styles.select}
                  value={effectiveLeaderId}
                  onChange={(event) => {
                    setSelectedLeaderId(event.target.value);
                    setConfirmReplaceLeader(false);
                  }}
                >
                  {eligibleLeaders.map((candidate) => (
                    <option key={candidate.participationId} value={candidate.participationId}>
                      {candidate.summary?.displayName ?? candidate.participationId}
                    </option>
                  ))}
                </select>
                {confirmReplaceLeader && leaderName ? (
                  <p className={styles.confirmPrompt}>
                    {t('teams:actions.replaceConfirmPrompt', {
                      current: leaderName,
                      next: selectedLeaderName,
                    })}
                  </p>
                ) : null}
                <div className={styles.actionsRow}>
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    aria-busy={submitting}
                    disabled={submitting}
                  >
                    {submitting
                      ? t('teams:actions.saving')
                      : confirmReplaceLeader
                        ? t('teams:actions.confirmReplace')
                        : team.leaderParticipationId
                          ? t('teams:actions.replaceLeader')
                          : t('teams:actions.appointLeader')}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      setActiveForm(undefined);
                      setConfirmReplaceLeader(false);
                    }}
                  >
                    {t('teams:actions.cancel')}
                  </button>
                </div>
              </>
            )}
          </form>
        ) : null}

        {activeForm === 'invite' ? (
          <form className={styles.formBox} onSubmit={handleInviteSubmit}>
            {eligibleInvitees.length === 0 ? (
              <EmptyState>{t('teams:actions.noEligibleInvitees')}</EmptyState>
            ) : (
              <>
                <label htmlFor={inviteSelectId} className={styles.label}>
                  {t('teams:actions.inviteSelectLabel')}
                </label>
                <select
                  id={inviteSelectId}
                  className={styles.select}
                  value={effectiveInviteeId}
                  onChange={(event) => {
                    setSelectedInviteeId(event.target.value);
                  }}
                >
                  {eligibleInvitees.map((candidate) => (
                    <option key={candidate.participationId} value={candidate.participationId}>
                      {candidate.summary?.displayName ?? candidate.participationId}
                    </option>
                  ))}
                </select>
                <div className={styles.actionsRow}>
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    aria-busy={submitting}
                    disabled={submitting}
                  >
                    {submitting ? t('teams:actions.saving') : t('teams:actions.sendInvite')}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => setActiveForm(undefined)}
                  >
                    {t('teams:actions.cancel')}
                  </button>
                </div>
              </>
            )}
          </form>
        ) : null}

        {activeForm === 'add-member' ? (
          <form className={styles.formBox} onSubmit={handleAddMemberSubmit}>
            <label htmlFor={addMemberSelectId} className={styles.label}>
              {t('teams:actions.addMemberSelectLabel')}
            </label>
            <select
              id={addMemberSelectId}
              className={styles.select}
              value={effectiveAddMemberId}
              onChange={(event) => {
                setSelectedAddMemberId(event.target.value);
              }}
            >
              {movableIn.map((candidate) => (
                <option key={candidate.participationId} value={candidate.participationId}>
                  {candidate.summary?.displayName ?? candidate.participationId}
                </option>
              ))}
            </select>
            <div className={styles.actionsRow}>
              <button
                type="submit"
                className={styles.primaryButton}
                aria-busy={submitting}
                disabled={submitting}
              >
                {submitting ? t('teams:actions.saving') : t('teams:actions.confirmAddMember')}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setActiveForm(undefined)}
              >
                {t('teams:actions.cancel')}
              </button>
            </div>
          </form>
        ) : null}

        <div>
          <h4 className={styles.subHeading}>
            {t('teams:overview.membersHeading', { count: members.length })}
          </h4>
          {members.length === 0 ? (
            <EmptyState>{t('teams:overview.noMembers')}</EmptyState>
          ) : (
            <ul className={styles.list}>
              {members.map((member) => (
                <TeamMemberRow
                  key={member.participationId}
                  member={member}
                  team={team}
                  otherTeams={otherTeams}
                  canManage={canManage}
                />
              ))}
            </ul>
          )}
        </div>

        {invitationItems.length > 0 ? (
          <div>
            <h4 className={styles.subHeading}>
              {t('teams:overview.invitationsHeading', { count: invitationItems.length })}
            </h4>
            <ul className={styles.list}>
              {invitationItems.map((inv) => (
                <li key={inv.invitationId} className={styles.muted}>
                  <bdi>{inv.displayName}</bdi> · {inv.invitedAt}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </article>
    </li>
  );
}
