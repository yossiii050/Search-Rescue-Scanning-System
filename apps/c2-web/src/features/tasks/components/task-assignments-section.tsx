import type { Assignment, IncidentTask } from '@sar/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatDateTime, formatPercent } from '../../../shared/lib/format';
import { useOperationsClient } from '../../commands';
import {
  selectParticipantIds,
  selectParticipants,
  selectTaskCoverageById,
  selectTeamIds,
  selectTeams,
  useIncidentResync,
  useIncidentSelector,
} from '../../incident-state';
import {
  canAssignTask,
  canCancelAssignment,
  canCloseTask,
  canSuspendTask,
  eligibleIndependentAssignees,
} from '../model/task-assignment-rules';
import { formatTaskCommandError } from '../model/task-validation';
import styles from './tasks.module.css';
import { EmptyState, StateBadge } from '../../../shared/ui';

interface TaskAssignmentsSectionProps {
  readonly task: IncidentTask;
  readonly canManage: boolean;
}

const TEAM_PREFIX = 'team:';
const PARTICIPATION_PREFIX = 'participation:';

/**
 * Assignments of one task (FR-403, FR-408, FR-410, FR-411, FR-412): assign to a team or an
 * independent participant (Casual is never offered), cancel for reassignment, close a reported
 * task, suspend with an optional reason. Every command carries the task version, a stale one
 * is rejected by the server and the incident view is reloaded (FR-403 AC 3, FR-709).
 */
export function TaskAssignmentsSection({ task, canManage }: TaskAssignmentsSectionProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const operations = useOperationsClient();
  const resync = useIncidentResync();
  const teams = useIncidentSelector(selectTeams);
  const teamIds = useIncidentSelector(selectTeamIds);
  const participants = useIncidentSelector(selectParticipants);
  const participantIds = useIncidentSelector(selectParticipantIds);
  const coverageById = useIncidentSelector(selectTaskCoverageById);

  const headingId = useId();
  const assigneeSelectId = useId();
  const suspendReasonId = useId();
  const [selected, setSelected] = useState('');
  const [suspending, setSuspending] = useState(false);
  const [suspendReason, setSuspendReason] = useState('');
  const [busy, setBusy] = useState<'assign' | 'cancel' | 'close' | 'suspend' | undefined>(
    undefined,
  );
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const independents = eligibleIndependentAssignees(participantIds, participants);
  const teamOptions = teamIds.flatMap((id) => {
    const team = teams[id];
    return team ? [team] : [];
  });
  const hasOptions = teamOptions.length > 0 || independents.length > 0;

  function assigneeLabel(assignee: Assignment['assignee']): string {
    if (assignee.kind === 'team') {
      return teams[assignee.id]?.name ?? assignee.id;
    }
    return participants[assignee.id]?.summary?.displayName ?? assignee.id;
  }

  async function run(kind: NonNullable<typeof busy>, command: () => Promise<unknown>) {
    setErrorMessage(undefined);
    setBusy(kind);
    try {
      await command();
      return true;
    } catch (error) {
      const formatted = formatTaskCommandError(error, t, language);
      setErrorMessage(formatted.message);
      if (formatted.isConflict) resync('operations');
      return false;
    } finally {
      setBusy(undefined);
    }
  }

  async function handleAssign() {
    if (!operations || selected === '') return;
    const assignee = selected.startsWith(TEAM_PREFIX)
      ? { kind: 'team', id: selected.slice(TEAM_PREFIX.length) }
      : { kind: 'participation', id: selected.slice(PARTICIPATION_PREFIX.length) };
    const ok = await run('assign', () =>
      operations.assignTask(task.taskId, { assignee, expectedVersion: task.version }),
    );
    if (ok) setSelected('');
  }

  async function handleCancel(assignment: Assignment) {
    if (!operations) return;
    await run('cancel', () =>
      operations.cancelAssignment(assignment.assignmentId, { expectedVersion: task.version }),
    );
  }

  async function handleClose() {
    if (!operations) return;
    await run('close', () => operations.closeTask(task.taskId, { expectedVersion: task.version }));
  }

  async function handleSuspend() {
    if (!operations) return;
    const reason = suspendReason.trim();
    const ok = await run('suspend', () =>
      operations.suspendTask(task.taskId, {
        expectedVersion: task.version,
        ...(reason.length > 0 ? { reason } : {}),
      }),
    );
    if (ok) {
      setSuspending(false);
      setSuspendReason('');
    }
  }

  const assignmentRows = task.assignments.map((assignment) => ({
    assignment,
    stateLabel: codeLabel(t, 'state', assignment.state),
  }));
  const coverage = coverageById[task.taskId];
  const showAssign = canManage && canAssignTask(task);
  const showClose = canManage && canCloseTask(task);
  const showSuspend = canManage && canSuspendTask(task);
  const isTerminal = !canAssignTask(task);

  return (
    <section className={styles.assignments} aria-labelledby={headingId}>
      <h4 id={headingId} className={styles.sectionTitle}>
        {t('tasks:assignments.title')}
      </h4>

      {task.assignments.length === 0 ? (
        <EmptyState>{t('tasks:assignments.empty')}</EmptyState>
      ) : (
        <ul className={styles.list}>
          {assignmentRows.map(({ assignment, stateLabel }) => {
            return (
              <li key={assignment.assignmentId} className={styles.assignment}>
                <div className={styles.headerRow}>
                  <span className={styles.taskName}>
                    {assigneeLabel(assignment.assignee)}{' '}
                    <span className={styles.muted}>
                      (
                      {assignment.assignee.kind === 'team'
                        ? t('tasks:assignments.assigneeKindTeam')
                        : t('tasks:assignments.assigneeKindParticipation')}
                      )
                    </span>
                  </span>
                  <StateBadge code={assignment.state} label={stateLabel} />
                </div>
                <p className={styles.hint}>
                  {t('tasks:assignments.assignedAt', {
                    time: formatDateTime(assignment.assignedAt, language),
                  })}
                  {assignment.respondedAt
                    ? ` · ${t('tasks:assignments.respondedAt', {
                        time: formatDateTime(assignment.respondedAt, language),
                      })}`
                    : ''}
                </p>
                {assignment.rejectReason ? (
                  <p className={styles.hint}>
                    {t('tasks:assignments.rejectReason', { reason: assignment.rejectReason })}
                  </p>
                ) : null}
                {assignment.outcome ? (
                  <p className={styles.hint}>
                    {t('tasks:assignments.outcomeLabel', {
                      outcome: codeLabel(t, 'taskOutcome', assignment.outcome.code),
                    })}
                    {assignment.outcome.reason
                      ? ` · ${t('tasks:assignments.outcomeReason', { reason: assignment.outcome.reason })}`
                      : ''}
                    {` · ${
                      assignment.outcome.coveredPct !== undefined
                        ? t('tasks:assignments.outcomeCoverage', {
                            value: formatPercent(assignment.outcome.coveredPct, language, 1),
                          })
                        : t('tasks:assignments.outcomeCoverageNone')
                    }`}
                  </p>
                ) : null}
                {assignment.endReason ? (
                  <p className={styles.hint}>
                    {t('tasks:assignments.endReasonLabel', {
                      reason: codeLabel(t, 'endReason', assignment.endReason),
                    })}
                  </p>
                ) : null}
                {canManage && canCancelAssignment(task, assignment) ? (
                  <div className={styles.actionsRow}>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      aria-busy={busy === 'cancel'}
                      disabled={busy !== undefined}
                      onClick={() => void handleCancel(assignment)}
                    >
                      {busy === 'cancel'
                        ? t('tasks:assignments.cancelling')
                        : t('tasks:assignments.cancelButton')}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {isTerminal ? (
        <p className={styles.hint} role="status">
          {t('tasks:assignments.closedNote')}
          {coverage
            ? ` ${t('tasks:details.coverageValue', {
                value: formatPercent(coverage.coveredPct, language, 1),
              })}`
            : ''}
          {task.suspendReason
            ? ` ${t('tasks:assignments.suspendedReason', { reason: task.suspendReason })}`
            : ''}
        </p>
      ) : null}

      {showAssign ? (
        <div className={styles.field}>
          <label className={styles.label} htmlFor={assigneeSelectId}>
            {t('tasks:assignments.assign.label')}
          </label>
          {hasOptions ? (
            <>
              <select
                id={assigneeSelectId}
                className={styles.select}
                value={selected}
                disabled={busy !== undefined}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">{t('tasks:assignments.assign.placeholder')}</option>
                {teamOptions.length > 0 ? (
                  <optgroup label={t('tasks:assignments.assign.teamsGroup')}>
                    {teamOptions.map((team) => (
                      <option key={team.teamId} value={`${TEAM_PREFIX}${team.teamId}`}>
                        {team.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {independents.length > 0 ? (
                  <optgroup label={t('tasks:assignments.assign.participantsGroup')}>
                    {independents.map((summary) => (
                      <option
                        key={summary.participationId}
                        value={`${PARTICIPATION_PREFIX}${summary.participationId}`}
                      >
                        {summary.displayName}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
              <p className={styles.hint}>{t('tasks:assignments.assign.hint')}</p>
              <div className={styles.actionsRow}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  aria-busy={busy === 'assign'}
                  disabled={busy !== undefined || selected === ''}
                  onClick={() => void handleAssign()}
                >
                  {busy === 'assign'
                    ? t('tasks:assignments.assign.submitting')
                    : t('tasks:assignments.assign.submit')}
                </button>
              </div>
            </>
          ) : (
            <EmptyState>{t('tasks:assignments.assign.noEligible')}</EmptyState>
          )}
        </div>
      ) : null}

      {errorMessage ? (
        <div className={styles.alertError} role="alert">
          {errorMessage}
        </div>
      ) : null}

      {showClose || showSuspend ? (
        <div className={styles.actionsRow}>
          {showClose ? (
            <button
              type="button"
              className={styles.primaryButton}
              aria-busy={busy === 'close'}
              disabled={busy !== undefined}
              onClick={() => void handleClose()}
            >
              {busy === 'close'
                ? t('tasks:assignments.closing')
                : t('tasks:assignments.closeButton')}
            </button>
          ) : null}
          {showSuspend && !suspending ? (
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={busy !== undefined}
              onClick={() => setSuspending(true)}
            >
              {t('tasks:assignments.suspend.button')}
            </button>
          ) : null}
        </div>
      ) : null}

      {showSuspend && suspending ? (
        <div className={styles.formBox}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={suspendReasonId}>
              {t('tasks:assignments.suspend.reasonLabel')}
            </label>
            <textarea
              id={suspendReasonId}
              className={styles.textarea}
              maxLength={500}
              value={suspendReason}
              disabled={busy !== undefined}
              onChange={(event) => setSuspendReason(event.target.value)}
            />
          </div>
          <div className={styles.actionsRow}>
            <button
              type="button"
              className={styles.primaryButton}
              aria-busy={busy === 'suspend'}
              disabled={busy !== undefined}
              onClick={() => void handleSuspend()}
            >
              {busy === 'suspend'
                ? t('tasks:assignments.suspend.confirming')
                : t('tasks:assignments.suspend.confirm')}
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={busy !== undefined}
              onClick={() => {
                setSuspending(false);
                setSuspendReason('');
              }}
            >
              {t('tasks:assignments.suspend.cancel')}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
