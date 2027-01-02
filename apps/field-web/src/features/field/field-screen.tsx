import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import { fieldCodeKey, liveScanningMs, mayHoldSubjects, type FieldCore } from '../../core';
import {
  useCollection,
  useMapData,
  useCore,
  useIsTeamLeader,
  useParticipation,
  useSession,
} from '../../core/react';
import { FieldMap } from '../../map';
import {
  BottomSheet,
  Button,
  Figure,
  formatDistance,
  formatScanTime,
  IconAlertTriangle,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconUsers,
  PhoneLink,
  Toast,
} from '../../ui';
import { flowPath } from '../onboarding';
import { CheckOutControls } from '../checkout';
import { CriticalActions, SosStrip } from '../critical-actions';
import { ReadinessBanner } from '../readiness';
import { TeamAlertStrip } from '../team';
import { AssignmentAnswer, OwnOutcomeReport } from '../assignment';
import { InvitationsCard } from '../invitations';
import { ExerciseMarking } from '../exercise';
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

/**
 * Publishes the height of the top instrument chrome as `--hud-block-size`, so the toasts of the app frame show below it
 * instead of over the status bar (it wraps, and notices grow it).
 */
function useHudSize(): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(() =>
      root.setProperty('--hud-block-size', `${element.offsetHeight}px`),
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.removeProperty('--hud-block-size');
    };
  }, []);
  return ref;
}

/**
 * The field screen (S8-24, baseline B hero): full-screen map, the §4.2 status bar, and the
 * bottom dock with the one primary action — Start scan from `joined` through the readiness
 * check (FR-503 AC 1), Pause while scanning, Resume while paused — plus task, team, live
 * figures, and the check-out entry in the expanded sheet. The screen covers the app header, so the
 * caller passes what the header holds as `account`, shown at the end of the sheet (FR-103).
 */
export function FieldScreen({ account }: { account?: ReactNode } = {}) {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();
  const isLeader = useIsTeamLeader();
  const collection = useCollection();
  const coverage = useMapData().ownCoverage;
  const hasCoverage = coverage.length > 0;
  const hasLowAccuracy = coverage.some((area) => area.quality !== 'normal');
  const navigate = useNavigate();
  const hud = useHudSize();
  const now = useCoreNow(core);
  const [expanded, setExpanded] = useState(false);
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
        aria-busy={actionBusy}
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
        aria-busy={actionBusy}
        onClick={() => void runAction(() => core.resume())}
      >
        {t('field-ui:field.resume')}
      </Button>
    );

  return (
    <main data-screen="field" className={styles.screen}>
      <FieldMap className={styles.map} />

      <div ref={hud} className={styles.top}>
        <ExerciseMarking />
        <FieldStatusBar />
        <div className={styles.notices}>
          <SosStrip />
          <TeamAlertStrip />
          <InvitationsCard />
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
              <CheckOutControls />
            </section>
            {mayHoldSubjects(view) ? (
              <section className={styles.detailBlock}>
                <Button
                  variant="secondary"
                  icon={IconUsers}
                  className={styles.teamEntry}
                  onClick={() => void navigate('/subjects')}
                >
                  {t('field-ui:subjects.title')}
                </Button>
              </section>
            ) : null}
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
                  <AssignmentAnswer />
                  <OwnOutcomeReport />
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
                  {!isLeader && view.team.leaderName ? (
                    <p className={styles.detailText} dir="auto">
                      {t('field-ui:field.teamLeader', { name: view.team.leaderName })}
                    </p>
                  ) : null}
                  {!isLeader && view.team.leaderPhone ? (
                    <PhoneLink
                      phone={view.team.leaderPhone}
                      label={t('field-ui:team.call', {
                        name: view.team.leaderName ?? '',
                        phone: view.team.leaderPhone,
                      })}
                    />
                  ) : null}
                  {isLeader ? (
                    <>
                      <p className={styles.detailMuted}>{t('field-ui:field.youLead')}</p>
                      <Button
                        variant="secondary"
                        icon={IconUsers}
                        className={styles.teamEntry}
                        onClick={() => void navigate('/team')}
                      >
                        {t('field-ui:team.entry')}
                      </Button>
                    </>
                  ) : null}
                </>
              ) : (
                <p className={styles.detailMuted}>{t('field-ui:field.noTeam')}</p>
              )}
            </section>
            {account ? <section className={styles.account}>{account}</section> : null}
          </div>
        }
      >
        <div className={styles.sheetBody}>
          <div className={styles.taskRow}>
            {view.assignment ? (
              <p className={styles.taskName}>{view.assignment.taskName}</p>
            ) : (
              <p className={styles.taskNone}>{t('field-ui:field.noTask')}</p>
            )}
            {/* FR-610: the coverage on the map is an estimate, and says so. */}
            {hasCoverage ? (
              <p className={styles.coverageLegend}>
                <span className={styles.coverageSwatch} aria-hidden="true" />
                {t('field-ui:field.coverageLegend')}
                {hasLowAccuracy ? (
                  <>
                    <span className={styles.coverageSwatchLow} aria-hidden="true" />
                    {t('field-ui:field.coverageLowAccuracy')}
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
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
          <div className={styles.dockRow}>
            {primary}
            {checkOut.status === 'none' && !expanded ? (
              <Button
                variant="danger-ghost"
                className={styles.exit}
                onClick={() => setExpanded(true)}
              >
                {t('field-ui:field.checkOut')}
              </Button>
            ) : null}
          </div>
        </div>
      </BottomSheet>
    </main>
  );
}
