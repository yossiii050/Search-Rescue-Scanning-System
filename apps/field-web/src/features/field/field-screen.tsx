import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import { fieldCodeKey, liveScanningMs, type FieldCore } from '../../core';
import { useCollection, useCore, useParticipation, useSession } from '../../core/react';
import { FieldMap } from '../../map';
import {
  BottomSheet,
  Button,
  ExerciseBanner,
  Figure,
  IconAlertTriangle,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  Toast,
} from '../../ui';
import { flowPath } from '../onboarding';
import { CriticalActions, SosStrip } from '../critical-actions';
import { ReadinessBanner } from '../readiness';
import styles from './field-screen.module.css';
import { FieldStatusBar } from './status-bar';

/** A clock that follows `core.now()` (never the screen's own time), ticking once a second. */
function useCoreNow(core: FieldCore): number {
  const [now, setNow] = useState(() => core.now());
  useEffect(() => {
    const id = setInterval(() => setNow(core.now()), 1000);
    return () => clearInterval(id);
  }, [core]);
  return now;
}

/** `1:24:36` (hours without a leading zero, like the baseline B hero figure). */
export function formatScanTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const two = (value: number) => String(value).padStart(2, '0');
  return `${hours}:${two(minutes)}:${two(seconds)}`;
}

/** Meters under a kilometer, then kilometers with two decimals (`3.82 km`). */
export function formatDistance(meters: number): { value: string; unit: string } {
  if (meters < 1000) return { value: String(Math.round(meters)), unit: 'm' };
  return { value: (meters / 1000).toFixed(2), unit: 'km' };
}

/**
 * The field screen (S8-24, baseline B hero): full-screen map, the §4.2 status bar, and the
 * bottom dock with the one primary action — Start scan from `joined` through the readiness
 * check (FR-503 AC 1), Pause while scanning, Resume while paused — plus task, team, live
 * figures, and the check-out entry in the expanded sheet.
 */
export function FieldScreen() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();
  const collection = useCollection();
  const navigate = useNavigate();
  const now = useCoreNow(core);
  const [expanded, setExpanded] = useState(false);
  const [confirmingCheckOut, setConfirmingCheckOut] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);

  const target = flowPath(session, participation);
  if (target !== '/field') return <Navigate to={target} replace />;
  if (participation.phase !== 'participating') return null;

  const { view, checkOut } = participation;
  const state = view.participation.state;

  const scanTime = formatScanTime(liveScanningMs(collection, now));
  const distance = formatDistance(collection.distanceM);
  const hiddenMinutes = collection.hiddenTime
    ? Math.max(1, Math.round(collection.hiddenTime.hiddenMs / 60_000))
    : null;

  /** Runs Pause/Resume and surfaces a failure (e.g. offline), never silently (FR-515). */
  const runAction = async (command: () => Promise<{ ok: boolean }>) => {
    setActionBusy(true);
    const result = await command();
    setActionFailed(!result.ok);
    setActionBusy(false);
  };

  const primary =
    checkOut.status !== 'none' ? null : state === 'joined' ? (
      <Button
        variant="primary"
        icon={IconPlayerPlayFilled}
        className={styles.primary}
        onClick={() => void navigate('/readiness', { state: { intent: 'scan' } })}
      >
        {t('field-ui:field.start')}
      </Button>
    ) : state === 'scanning' ? (
      <Button
        variant="secondary"
        icon={IconPlayerPauseFilled}
        className={styles.primary}
        disabled={actionBusy}
        onClick={() => void runAction(() => core.pause())}
      >
        {t('field-ui:field.pause')}
      </Button>
    ) : (
      <Button
        variant="primary"
        icon={IconPlayerPlayFilled}
        className={styles.primary}
        disabled={actionBusy}
        onClick={() => void runAction(() => core.resume())}
      >
        {t('field-ui:field.resume')}
      </Button>
    );

  return (
    <main data-screen="field" className={styles.screen}>
      <FieldMap className={styles.map} />

      <div className={styles.top}>
        {view.incident.mode === 'exercise' ? (
          <ExerciseBanner>{t('field-ui:exercise.banner')}</ExerciseBanner>
        ) : null}
        <FieldStatusBar />
        <div className={styles.notices}>
          <SosStrip />
          <ReadinessBanner />
          {hiddenMinutes !== null ? (
            <Toast
              tone="warn"
              icon={IconAlertTriangle}
              dismissLabel={t('field-ui:field.hiddenDismiss')}
              onDismiss={() => core.dismissHiddenTimeNotice()}
            >
              {t('field-ui:field.hiddenNotice', { minutes: hiddenMinutes })}
            </Toast>
          ) : null}
        </div>
      </div>

      <CriticalActions className={styles.sos} />

      <BottomSheet
        expanded={expanded}
        onExpandedChange={setExpanded}
        toggleLabel={t('field-ui:field.sheetToggle')}
        expandedContent={
          <div className={styles.details}>
            <section className={styles.detailBlock}>
              <h2 className="kLabel">{t('field-ui:field.taskLabel')}</h2>
              {view.assignment ? (
                <>
                  <p className={styles.detailTitle}>{view.assignment.taskName}</p>
                  <p className={styles.detailMuted}>
                    {t(fieldCodeKey('assignmentState', view.assignment.state))}
                  </p>
                  {view.assignment.instructions ? (
                    <p className={styles.detailText}>{view.assignment.instructions}</p>
                  ) : null}
                </>
              ) : (
                <p className={styles.detailMuted}>{t('field-ui:field.noTask')}</p>
              )}
            </section>
            <section className={styles.detailBlock}>
              <h2 className="kLabel">{t('field-ui:field.teamLabel')}</h2>
              {view.team ? (
                <>
                  <p className={styles.detailTitle}>{view.team.name}</p>
                  {view.team.isLeader ? (
                    <p className={styles.detailMuted}>{t('field-ui:field.youLead')}</p>
                  ) : null}
                </>
              ) : (
                <p className={styles.detailMuted}>{t('field-ui:field.noTeam')}</p>
              )}
            </section>
            <section className={styles.detailBlock}>
              {checkOut.status === 'pending' ? (
                <p className={styles.detailMuted} role="status">
                  {t('field-ui:field.checkOutPending')}
                </p>
              ) : confirmingCheckOut ? (
                <>
                  <p className={styles.detailText}>{t('field-ui:field.checkOutExplain')}</p>
                  <div className={styles.checkOutRow}>
                    <Button variant="danger" onClick={() => void core.checkOut()}>
                      {t('field-ui:field.checkOutConfirm')}
                    </Button>
                    <Button variant="quiet" onClick={() => setConfirmingCheckOut(false)}>
                      {t('field-ui:field.checkOutCancel')}
                    </Button>
                  </div>
                </>
              ) : (
                <Button variant="danger-ghost" onClick={() => setConfirmingCheckOut(true)}>
                  {t('field-ui:field.checkOut')}
                </Button>
              )}
            </section>
          </div>
        }
      >
        <div className={styles.sheetBody}>
          {view.assignment ? (
            <p className={styles.taskName}>{view.assignment.taskName}</p>
          ) : (
            <p className={styles.taskNone}>{t('field-ui:field.noTask')}</p>
          )}
          <div className={styles.figures}>
            <Figure label={t('field-ui:field.scanTime')} value={scanTime} />
            <Figure
              label={t('field-ui:field.distance')}
              value={distance.value}
              unit={distance.unit}
            />
            {view.assignment ? (
              <Figure
                label={t('field-ui:field.sweep')}
                value={view.assignment.sweepWidthM}
                unit="m"
                size="small"
              />
            ) : null}
          </div>
          {actionFailed ? (
            <p className={styles.actionError} role="alert">
              {t('field-ui:field.actionFailed')}
            </p>
          ) : null}
          {primary}
        </div>
      </BottomSheet>
    </main>
  );
}
