import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useNavigate } from 'react-router';
import {
  useCollection,
  useCore,
  useParticipation,
  useReadiness,
  useSession,
} from '../../core/react';
import {
  Button,
  Checklist,
  ExerciseBanner,
  IconApps,
  IconBattery3,
  IconClockHour4,
  IconCurrentLocation,
  IconDeviceMobile,
  IconGps,
  IconMapPin,
  IconVolume,
  type ChecklistItem,
  type IconGlyph,
} from '../../ui';
import { flowPath } from '../onboarding';
import { SosStrip } from '../critical-actions';
import { evaluateReadiness, type ReadinessCheck } from './checks';
import styles from './readiness-screen.module.css';

const ITEM_ICON: Record<ReadinessCheck['id'], IconGlyph> = {
  location: IconMapPin,
  positionFix: IconGps,
  keepOpen: IconDeviceMobile,
  standalone: IconApps,
  accuracy: IconCurrentLocation,
  sound: IconVolume,
  battery: IconBattery3,
  clock: IconClockHour4,
};

/**
 * The readiness check of `field-web-direction.md` §5: runs before the join request and before
 * Start scan (the router state carries the intent). Blocking items disable Continue, so nothing
 * is sent while one fails (FR-304 AC 1–3); warnings never gate (AC 4).
 */
export function ReadinessScreen() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();
  const readiness = useReadiness();
  const collection = useCollection();
  const navigate = useNavigate();
  const location = useLocation();
  const [soundFailed, setSoundFailed] = useState(false);
  const [scanFailed, setScanFailed] = useState(false);

  const state = location.state as { intent?: 'join' | 'scan' } | null;
  const intent = state?.intent;

  if (session.status !== 'signed-in') {
    return <Navigate to={flowPath(session, participation)} replace />;
  }
  // The join intent lives in `browsing`: once join() runs the flow routes take over (waiting
  // shows the progress and carries a failed join back to the join screen with its error).
  if (intent === 'join') {
    if (participation.phase !== 'browsing') {
      return <Navigate to={flowPath(session, participation)} replace />;
    }
    if (!participation.selectedIncidentId) {
      return <Navigate to="/incidents" replace />;
    }
  }
  if (intent === 'scan' && participation.phase !== 'participating') {
    return <Navigate to={flowPath(session, participation)} replace />;
  }

  const checks = evaluateReadiness(readiness, collection);
  const blocked = checks.some((check) => check.kind === 'blocking' && check.state !== 'pass');

  const enableLocation = () => void core.enableLocation();
  const enableSound = async () => {
    const result = await core.enableSound();
    setSoundFailed(!result.ok);
  };

  const description = (check: ReadinessCheck): string | null => {
    switch (check.id) {
      case 'location':
        if (check.state === 'pass') return null;
        return readiness.locationPermission === 'denied'
          ? t('field-ui:readiness.location.denied')
          : t('field-ui:readiness.location.fix');
      case 'positionFix':
        if (check.state === 'pass') return null;
        return check.state === 'checking'
          ? t('field-ui:readiness.positionFix.waiting')
          : t('field-ui:readiness.positionFix.needsLocation');
      case 'keepOpen':
        return check.state === 'pass' ? null : t('field-ui:readiness.keepOpen.explain');
      case 'standalone':
        return check.state === 'pass'
          ? t('field-ui:readiness.standalone.done')
          : t('field-ui:readiness.standalone.guide');
      case 'accuracy':
        return check.state === 'pass'
          ? t('field-ui:readiness.accuracy.good')
          : t('field-ui:readiness.accuracy.settling');
      case 'sound':
        if (check.state === 'pass') return t('field-ui:readiness.sound.done');
        return soundFailed
          ? t('field-ui:readiness.sound.failed')
          : t('field-ui:readiness.sound.explain');
      case 'battery':
        if (check.state === 'unknown') return t('field-ui:readiness.battery.notAvailable');
        return check.state === 'fail'
          ? t('field-ui:readiness.battery.low')
          : t('field-ui:readiness.battery.ok');
      case 'clock':
        return t('field-ui:readiness.clock.explain');
    }
  };

  const action = (check: ReadinessCheck) => {
    if (check.state === 'pass') return undefined;
    switch (check.id) {
      case 'location':
        return readiness.locationPermission === 'denied' ? undefined : (
          <Button variant="secondary" onClick={enableLocation}>
            {t('field-ui:readiness.location.enable')}
          </Button>
        );
      case 'keepOpen':
        return (
          <Button variant="secondary" onClick={() => core.acknowledgeKeepOpen()}>
            {t('field-ui:readiness.keepOpen.ack')}
          </Button>
        );
      case 'sound':
        return (
          <Button variant="secondary" onClick={() => void enableSound()}>
            {t('field-ui:readiness.sound.enable')}
          </Button>
        );
      default:
        return undefined;
    }
  };

  const badge = (check: ReadinessCheck): string | undefined => {
    // Mark the gating items in text, so "required" is never conveyed by color alone (NFR-905).
    if (check.kind === 'blocking') return t('field-ui:readiness.required');
    if (check.id === 'accuracy' && readiness.accuracyM !== null) {
      return t('field-ui:readiness.accuracy.value', { m: Math.round(readiness.accuracyM) });
    }
    if (check.id === 'battery' && readiness.batteryLevel !== null) {
      return `${Math.round(readiness.batteryLevel)}%`;
    }
    if (check.id === 'clock' && readiness.clockSkewSec !== null) {
      const skew = readiness.clockSkewSec;
      return skew > 0
        ? t('field-ui:readiness.clock.ahead', { s: skew })
        : t('field-ui:readiness.clock.behind', { s: -skew });
    }
    return undefined;
  };

  const items: ChecklistItem[] = checks.map((check) => ({
    id: check.id,
    kind: check.kind,
    state: check.state === 'unknown' ? 'unknown' : check.state,
    icon: ITEM_ICON[check.id],
    name: t(`field-ui:readiness.${check.id}.name`),
    description: description(check),
    badge: badge(check),
    stateLabel: t(`field-ui:readiness.state.${check.state}`),
    action: action(check),
  }));

  const proceed = () => {
    if (blocked) return;
    if (intent === 'join') {
      // join() reports the battery when known; a rejection routes back with joinError (S8-21).
      void core.join();
      return;
    }
    if (intent === 'scan') {
      setScanFailed(false);
      void core.startScan().then((result) => {
        if (result.ok) {
          void navigate('/field');
        } else {
          setScanFailed(true);
        }
      });
      return;
    }
    void navigate(flowPath(session, participation));
  };

  const continueLabel =
    intent === 'join'
      ? t('field-ui:readiness.continueJoin')
      : intent === 'scan'
        ? t('field-ui:readiness.continueScan')
        : t('field-ui:readiness.continueBack');

  return (
    <main data-screen="readiness" className={styles.screen}>
      <ExerciseBanner>{t('field-ui:exercise.banner')}</ExerciseBanner>
      <SosStrip />
      <header className={styles.head}>
        <h1 className={styles.title}>{t('field-ui:screens.readiness.title')}</h1>
        <p className={styles.intro}>{t('field-ui:readiness.intro')}</p>
      </header>

      <Checklist items={items} />

      <div className={styles.actions}>
        {blocked ? (
          <p className={styles.blockedNote} role="status">
            {t('field-ui:readiness.blockedNote')}
          </p>
        ) : null}
        {scanFailed ? (
          <p className={styles.blockedNote} role="alert">
            {t('field-ui:readiness.scanFailed')}
          </p>
        ) : null}
        <Button variant="primary" disabled={blocked} onClick={proceed}>
          {continueLabel}
        </Button>
        <Button variant="quiet" onClick={() => void navigate(-1)}>
          {t('field-ui:readiness.back')}
        </Button>
      </div>
    </main>
  );
}
