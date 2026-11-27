import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../shared/lib/code-label';
import { useIncidentSelector } from '../incident-state';
import type { FeedHealth, FeedStreamStatus, StreamName } from '../live-feed';
import { useFeedHealth } from './feed-health-context';
import styles from './stream-health-indicator.module.css';

type IndicatorState =
  | 'live'
  | 'connecting'
  | 'reconnecting'
  | 'disconnected'
  | 'resyncing'
  | 'failed';

const ALL_STREAMS: readonly StreamName[] = ['telemetry', 'operations', 'coverage'];

function deriveIndicatorState(
  feedHealth: FeedHealth | undefined,
  storeStreams: Readonly<Record<StreamName, { status: FeedStreamStatus }>>,
): IndicatorState {
  if (feedHealth?.connection === 'reconnecting') return 'reconnecting';
  if (feedHealth?.connection === 'disconnected') return 'disconnected';
  if (feedHealth?.connection === 'connecting') return 'connecting';

  const streamMap = feedHealth
    ? feedHealth.streams
    : {
        telemetry: storeStreams.telemetry.status,
        operations: storeStreams.operations.status,
        coverage: storeStreams.coverage.status,
      };

  const statuses: FeedStreamStatus[] = [];
  for (const stream of ALL_STREAMS) {
    const status = streamMap[stream];
    if (status === 'unavailable') continue;
    statuses.push(status);
    const storeStatus = storeStreams[stream].status;
    if (storeStatus === 'failed' || storeStatus === 'resyncing') {
      statuses.push(storeStatus);
    }
  }

  if (statuses.includes('failed')) return 'failed';
  if (statuses.includes('resyncing')) return 'resyncing';
  if (statuses.includes('loading') || statuses.includes('idle')) return 'connecting';
  return 'live';
}

/**
 * Compact connection and stream-health indicator in the C2 header (ICD-002 §1.1 rule 6, D4).
 * Ensures a disconnected, resyncing, or degraded feed is never presented as live, and surfaces
 * translated hub subscription reason codes (ICD-002 §2.2 rule 3).
 */
export function StreamHealthIndicator() {
  const { t } = useTranslation();
  const feedHealth = useFeedHealth();
  const storeStreams = useIncidentSelector((state) => state.streams);
  const state = deriveIndicatorState(feedHealth, storeStreams);
  const hubErrorCode = feedHealth?.hubErrorCode;

  let label: string;
  let toneClass: string | undefined;
  if (hubErrorCode) {
    label = codeLabel(t, 'reasonCode', hubErrorCode);
    toneClass = hubErrorCode === 'incident.lookup-unavailable' ? styles.warning : styles.danger;
  } else {
    switch (state) {
      case 'live':
        label = t('app-shell:health.live');
        toneClass = styles.live;
        break;
      case 'connecting':
        label = t('app-shell:health.connecting');
        toneClass = styles.warning;
        break;
      case 'reconnecting':
        label = t('app-shell:health.reconnecting');
        toneClass = styles.warning;
        break;
      case 'resyncing':
        label = t('app-shell:health.resyncing');
        toneClass = styles.warning;
        break;
      case 'disconnected':
        label = t('app-shell:health.disconnected');
        toneClass = styles.danger;
        break;
      case 'failed':
        label = t('app-shell:health.failed');
        toneClass = styles.danger;
        break;
    }
  }

  return (
    <div
      className={[styles.indicator, toneClass].filter(Boolean).join(' ')}
      role="group"
      aria-label={t('app-shell:health.label')}
      aria-live="polite"
    >
      <span className={styles.dot} aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
