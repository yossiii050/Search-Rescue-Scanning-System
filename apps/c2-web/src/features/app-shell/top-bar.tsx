import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { formatCount, formatElapsed, formatPercent } from '../../shared/lib/format';
import { useNow } from '../../shared/lib/use-now';
import { GlassPanel, Icon } from '../../shared/ui';
import { useUiActions, useUiState } from '../../shared/ui-state/ui-state';
import { AlertMuteButton, SoundEnableChip, useAlertsSummary } from '../alerts';
import { IncidentSwitcher, useIncidentTimes } from '../incidents';
import { selectIncident, selectOpenWarnings, useIncidentSelector } from '../incident-state';
import { useTopBarSummary } from '../panels';
import { useFeedHealth } from './feed-health-context';
import { StreamHealthIndicator } from './stream-health-indicator';
import styles from './top-bar.module.css';

/**
 * The floating top bar (design §3.3): incident name and switcher, the first unresolved subject,
 * elapsed time (from `IncidentSummary.openedAt` with `useIncidentTimes` fallback, OQ-044),
 * coverage % (an estimate, FR-610), active searchers, stream health, drone teaser, and the alerts
 * slot (bell + warning count, cross-incident indicator FR-710, sound unlock chip, mute switch).
 */
export function TopBar() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const { showView, setDroneOpen, resetForIncident } = useUiActions();
  const droneOpen = useUiState((state) => state.droneOpen);
  const incident = useIncidentSelector(selectIncident);
  const openWarnings = useIncidentSelector(selectOpenWarnings);
  const summary = useTopBarSummary();
  const times = useIncidentTimes();
  const health = useFeedHealth();
  const now = useNow();

  const { otherIncidents, totalOtherUnacknowledgedCritical } = useAlertsSummary({
    currentIncidentId: incident?.incidentId,
    connectionStatus: health?.connection,
  });

  // Never the id: it is only a tooltip of the name.
  const name = incident?.name ?? t('app-shell:topBar.unknown');

  // Prefer `IncidentSummary.openedAt` (ICD-002 v0.8, OQ-044); fall back to `useIncidentTimes` for older fixtures.
  const summaryOpenedMs =
    incident?.openedAt !== undefined ? Date.parse(incident.openedAt) : Number.NaN;
  const openedAtMs = Number.isFinite(summaryOpenedMs) ? summaryOpenedMs : times.openedAt;
  const elapsed =
    openedAtMs === undefined
      ? t('app-shell:topBar.unknown')
      : formatElapsed((times.closedAt ?? now) - openedAtMs, language);

  let subject: string;
  if (summary.subject) {
    subject = summary.subject.label;
  } else {
    subject = summary.subjectsResolved
      ? t('app-shell:topBar.subjectsResolved')
      : t('app-shell:topBar.noSubject');
  }

  const coverage =
    summary.coverage.kind === 'value'
      ? formatPercent(summary.coverage.coveredPct, language, 1)
      : t('app-shell:topBar.unknown');

  const handleOtherIncidentClick = () => {
    const target = otherIncidents[0];
    if (!target) return;
    resetForIncident();
    void navigate(`/incidents/${encodeURIComponent(target.incidentId)}`);
  };

  return (
    <GlassPanel
      blur
      chromeEdge="top"
      role="group"
      className={styles.bar}
      aria-label={t('app-shell:topBar.label')}
    >
      <div className={styles.group}>
        <IncidentSwitcher
          name={name}
          headingClassName={styles.name}
          selectClassName={styles.nameSelect}
        />
      </div>
      <button
        type="button"
        data-figure="subject"
        className={styles.subject}
        onClick={() => showView('subjects')}
        aria-label={t('app-shell:topBar.subjectOpen')}
      >
        <Icon name="subjects" size={16} />
        <span className={styles.subjectLabel}>
          <bdi>{subject}</bdi>
        </span>
        {summary.subject && summary.subject.more > 0 ? (
          <span className={styles.more}>
            {t('app-shell:topBar.more', { count: summary.subject.more })}
          </span>
        ) : null}
      </button>
      <dl className={styles.figures}>
        <div className={styles.figure}>
          <dt>{t('app-shell:topBar.elapsed')}</dt>
          <dd data-figure="elapsed" className={`${styles.value} ${styles.time}`}>
            {elapsed}
          </dd>
        </div>
        <div className={styles.figure}>
          <dt>{t('app-shell:topBar.coverage')}</dt>
          <dd data-figure="coverage" className={`${styles.value} ${styles.percent}`}>
            {coverage}
          </dd>
        </div>
        <div className={styles.figure}>
          <dt>{t('app-shell:topBar.searchers')}</dt>
          <dd data-figure="searchers" className={`${styles.value} ${styles.count}`}>
            {formatCount(summary.activeSearchers, language)}
          </dd>
        </div>
      </dl>
      <StreamHealthIndicator />
      <button
        type="button"
        data-figure="drone"
        className={styles.drone}
        aria-pressed={droneOpen}
        onClick={() => setDroneOpen(!droneOpen)}
      >
        <Icon name="drone" size={16} />
        <span>{t('app-shell:drone.button')}</span>
        <span className={styles.soon}>{t('app-shell:drone.soon')}</span>
      </button>
      <div className={styles.alertsSlot} data-slot="alerts">
        {totalOtherUnacknowledgedCritical > 0 ? (
          <button
            type="button"
            data-figure="other-incidents-alerts"
            className={styles.otherIncidents}
            aria-label={t('app-shell:topBar.otherIncidentsAlert', {
              count: totalOtherUnacknowledgedCritical,
            })}
            onClick={handleOtherIncidentClick}
          >
            <Icon name="bell-ringing" size={16} />
            <span>{formatCount(totalOtherUnacknowledgedCritical, language)}</span>
          </button>
        ) : null}
        <button
          type="button"
          data-figure="alerts-bell"
          className={styles.alertsBell}
          aria-label={t('app-shell:topBar.alertsOpen', { count: openWarnings.length })}
          onClick={() => showView('alerts')}
        >
          <Icon name="bell" size={16} />
          <span>{formatCount(openWarnings.length, language)}</span>
        </button>
        <SoundEnableChip />
        <AlertMuteButton />
      </div>
    </GlassPanel>
  );
}
