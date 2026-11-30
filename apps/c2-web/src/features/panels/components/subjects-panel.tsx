import type { Subject } from '@sar/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { useHasCapability } from '../../auth';
import { useOperationsClient, useSubjectVaultClient } from '../../commands';
import {
  selectIncident,
  selectSubjectIds,
  selectSubjects,
  useIncidentSelector,
} from '../../incident-state';
import { SubjectForm } from './subject-form';
import { SubjectPhoto } from './subject-photo';
import { SubjectResolveForm } from './subject-resolve-form';
import { SubjectSensitiveSection } from './subject-sensitive-section';
import styles from './subjects-panel.module.css';
import { EmptyState } from '../../../shared/ui';

export interface SubjectsPanelProps {
  /** Optional handler invoked when the user clicks the "End search" prompt after all subjects are resolved (FR-210 AC 3). */
  onPromptEndSearch?: (() => void) | undefined;
}

/**
 * Displays all subjects of the open incident with photo, non-sensitive details, resolution status,
 * add/edit/resolve forms, and an on-demand sensitive section backed by `subject-vault` (FR-208,
 * FR-209, FR-210, FR-705, FR-1006, ADR-0022).
 */
export function SubjectsPanel({ onPromptEndSearch }: SubjectsPanelProps = {}) {
  const { t } = useTranslation();
  const headingId = useId();
  const incident = useIncidentSelector(selectIncident);
  const subjectsMap = useIncidentSelector(selectSubjects);
  const subjectIds = useIncidentSelector(selectSubjectIds);
  const operations = useOperationsClient();
  const subjectVault = useSubjectVaultClient();

  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasManageCap = useHasCapability('subjects.manage', scopeMode);
  const hasResolveCap = useHasCapability('subjects.resolve', scopeMode);
  const hasSensitiveViewCap = useHasCapability('subjects.sensitive.view', scopeMode);

  const [adding, setAdding] = useState(false);
  const [editingSubjectId, setEditingSubjectId] = useState<string | undefined>(undefined);
  const [resolvingSubjectId, setResolvingSubjectId] = useState<string | undefined>(undefined);
  const [openSensitiveId, setOpenSensitiveId] = useState<string | undefined>(undefined);

  if (!incident) return null;

  const isClosed = incident.state === 'closed';
  const canManage = !isClosed && Boolean(operations) && hasManageCap;
  const canResolve = !isClosed && Boolean(operations) && hasResolveCap;
  const canViewSensitive = Boolean(subjectVault) && hasSensitiveViewCap;

  const subjects: Subject[] = subjectIds
    .map((id) => subjectsMap[id])
    .filter((s): s is Subject => s !== undefined);

  const allResolved =
    incident.state === 'open' &&
    incident.subStatus !== 'demobilizing' &&
    subjects.length > 0 &&
    subjects.every((s) => Boolean(s.resolution));

  const renderedSubjects = subjects.map((subject) => ({
    subject,
    resolutionLabel: subject.resolution
      ? codeLabel(t, 'subjectOutcomes', subject.resolution.outcome)
      : t('panels:subjects.unresolved'),
  }));

  return (
    <section className={styles.card} aria-labelledby={headingId}>
      <div className={styles.headerRow}>
        <h2 id={headingId} className={styles.heading}>
          {t('panels:subjects.title')}
        </h2>
        {canManage && !adding ? (
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => {
              setEditingSubjectId(undefined);
              setResolvingSubjectId(undefined);
              setAdding(true);
            }}
          >
            {t('panels:subjects.addButton')}
          </button>
        ) : null}
      </div>

      {allResolved ? (
        <div className={styles.promptBanner} role="status">
          <span>{t('panels:subjects.allResolvedPrompt')}</span>
          {onPromptEndSearch ? (
            <button type="button" className={styles.primaryButton} onClick={onPromptEndSearch}>
              {t('panels:subjects.endSearchAction')}
            </button>
          ) : null}
        </div>
      ) : null}

      {adding ? (
        <SubjectForm incidentId={incident.incidentId} onDone={() => setAdding(false)} />
      ) : null}

      {renderedSubjects.length === 0 ? (
        <EmptyState>{t('panels:subjects.empty')}</EmptyState>
      ) : (
        <ul className={styles.list}>
          {renderedSubjects.map(({ subject, resolutionLabel }) => {
            const isSensitiveOpen = canViewSensitive && openSensitiveId === subject.subjectId;
            return (
              <li key={subject.subjectId} className={styles.item}>
                <div className={styles.itemHeader}>
                  <SubjectPhoto subject={subject} />
                  <div className={styles.itemSummary}>
                    <strong>
                      <bdi>{subject.displayLabel}</bdi>
                    </strong>
                    <span
                      className={
                        subject.resolution
                          ? `${styles.badge} ${styles.badgeResolved}`
                          : styles.badge
                      }
                    >
                      {resolutionLabel}
                      {subject.resolution?.outcomeText ? (
                        <>
                          {' — '}
                          <bdi>{subject.resolution.outcomeText}</bdi>
                        </>
                      ) : null}
                    </span>
                    {subject.description ? (
                      <p className={styles.muted}>
                        <bdi>{subject.description}</bdi>
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className={styles.actionsRow}>
                  {canManage && editingSubjectId !== subject.subjectId ? (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => {
                        setAdding(false);
                        setResolvingSubjectId(undefined);
                        setEditingSubjectId(subject.subjectId);
                      }}
                    >
                      {t('panels:subjects.editButton')}
                    </button>
                  ) : null}
                  {canResolve && !subject.resolution && resolvingSubjectId !== subject.subjectId ? (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => {
                        setAdding(false);
                        setEditingSubjectId(undefined);
                        setResolvingSubjectId(subject.subjectId);
                      }}
                    >
                      {t('panels:subjects.resolve.button')}
                    </button>
                  ) : null}
                  {canViewSensitive ? (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() =>
                        setOpenSensitiveId((current) =>
                          current === subject.subjectId ? undefined : subject.subjectId,
                        )
                      }
                    >
                      {isSensitiveOpen
                        ? t('panels:subjects.sensitive.hideButton')
                        : t('panels:subjects.sensitive.showButton')}
                    </button>
                  ) : null}
                </div>

                {editingSubjectId === subject.subjectId ? (
                  <SubjectForm
                    incidentId={incident.incidentId}
                    subject={subject}
                    onDone={() => setEditingSubjectId(undefined)}
                  />
                ) : null}

                {resolvingSubjectId === subject.subjectId ? (
                  <SubjectResolveForm
                    subject={subject}
                    onDone={() => setResolvingSubjectId(undefined)}
                  />
                ) : null}

                {isSensitiveOpen ? (
                  <SubjectSensitiveSection
                    subjectId={subject.subjectId}
                    incidentMode={incident.mode}
                    isClosed={isClosed}
                    onClose={() => setOpenSensitiveId(undefined)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
