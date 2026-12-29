import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useHasCapability } from '../../auth';
import { describeCommandError, useOperationsClient } from '../../commands';
import {
  selectIncident,
  selectTeamIds,
  selectTeams,
  useIncidentSelector,
} from '../../incident-state';
import { TeamCard } from './team-card';
import styles from './teams.module.css';
import { EmptyState } from '../../../shared/ui';

/**
 * Teams overview and management panel (FR-309 to FR-315, S6-24).
 * Lists every team with its leader, members, states, current task, and pending invitations;
 * gates mutating actions behind `teams.manage` and `teams.invite` and hides them when closed.
 */
export function TeamsPanel() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const headingId = useId();
  const nameInputId = useId();

  const incident = useIncidentSelector(selectIncident);
  const teamIds = useIncidentSelector(selectTeamIds);
  const teams = useIncidentSelector(selectTeams);
  const operations = useOperationsClient();

  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasManageCap = useHasCapability('teams.manage', scopeMode);
  const hasInviteCap = useHasCapability('teams.invite', scopeMode);

  const [creating, setCreating] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  if (!incident) return null;

  const isClosed = incident.state === 'closed';
  const canManage = !isClosed && Boolean(operations) && hasManageCap;
  const canInvite = !isClosed && Boolean(operations) && hasInviteCap;

  const handleCreateSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    const trimmed = teamName.trim();
    if (trimmed.length === 0 || trimmed.length > 60) {
      setErrorMessage(t('teams:create.nameRequired'));
      return;
    }
    setErrorMessage(undefined);
    setSubmitting(true);
    try {
      await operations.createTeam(incident.incidentId, {
        name: trimmed,
        requestId: crypto.randomUUID(),
      });
      setTeamName('');
      setCreating(false);
    } catch (error: unknown) {
      setErrorMessage(describeCommandError(error, t, language).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <div className={styles.headerRow}>
        <h2 id={headingId} className={styles.title}>
          {t('teams:title')}
        </h2>
        {canManage && !creating ? (
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => {
              setErrorMessage(undefined);
              setTeamName('');
              setCreating(true);
            }}
          >
            {t('teams:create.button')}
          </button>
        ) : null}
      </div>

      {creating && canManage ? (
        <form
          className={styles.formBox}
          onSubmit={(event) => {
            void handleCreateSubmit(event);
          }}
        >
          {errorMessage ? (
            <div role="alert" className={styles.alertError}>
              {errorMessage}
            </div>
          ) : null}
          <label htmlFor={nameInputId} className={styles.label}>
            {t('teams:create.nameLabel')}
          </label>
          <input
            id={nameInputId}
            type="text"
            maxLength={60}
            className={styles.input}
            value={teamName}
            onChange={(event) => {
              setTeamName(event.target.value);
              if (errorMessage) setErrorMessage(undefined);
            }}
          />
          <div className={styles.actionsRow}>
            <button
              type="submit"
              className={styles.primaryButton}
              aria-busy={submitting}
              disabled={submitting}
            >
              {submitting ? t('teams:create.submitting') : t('teams:create.submit')}
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={submitting}
              onClick={() => {
                setCreating(false);
                setTeamName('');
                setErrorMessage(undefined);
              }}
            >
              {t('teams:create.cancel')}
            </button>
          </div>
        </form>
      ) : null}

      {teamIds.length === 0 ? (
        <EmptyState>{t('teams:empty')}</EmptyState>
      ) : (
        <ul className={styles.list}>
          {teamIds.map((teamId) => {
            const team = teams[teamId];
            if (!team) return null;
            return (
              <TeamCard key={teamId} team={team} canManage={canManage} canInvite={canInvite} />
            );
          })}
        </ul>
      )}
    </section>
  );
}
