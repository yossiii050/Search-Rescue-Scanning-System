import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useUiActions } from '../../../shared/ui-state/ui-state';
import { useRawTracksSelector } from '../../incident-state';
import { useLayerLegend, type LayerId, type LegendSymbol } from '../../map-layers';
import styles from './layer-legend.module.css';

function layerLabel(t: TFunction, layerId: LayerId): string {
  switch (layerId) {
    case 'search-area':
      return t('panels:legend.layers.searchArea');
    case 'raw-tracks':
      return t('panels:legend.layers.rawTracks');
    case 'reference-points':
      return t('panels:legend.layers.referencePoints');
    case 'participants':
      return t('panels:legend.layers.participants');
    case 'coverage':
      return t('panels:legend.layers.coverage');
    case 'coverage-gaps':
      return t('panels:legend.layers.coverageGaps');
    case 'tasks':
      return t('panels:legend.layers.tasks');
    case 'tails':
      return t('panels:legend.layers.tails');
  }
}

function symbolLabel(t: TFunction, symbol: LegendSymbol): string {
  switch (symbol) {
    case 'participant-ok':
      return t('panels:legend.symbols.ok');
    case 'participant-no-comms':
      return t('panels:legend.symbols.noComms');
    case 'participant-lost-contact':
      return t('panels:legend.symbols.lostContact');
    case 'participant-simulated':
      return t('panels:legend.symbols.simulated');
    case 'participant-low-accuracy':
      return t('panels:legend.symbols.lowAccuracy');
    case 'search-area':
      return t('panels:legend.symbols.searchArea');
    case 'reference-point':
      return t('panels:legend.symbols.referencePoint');
    case 'coverage-normal':
      return t('panels:legend.symbols.coverageNormal');
    case 'coverage-low-accuracy':
      return t('panels:legend.symbols.coverageLowAccuracy');
    case 'coverage-gaps':
      return t('panels:legend.symbols.coverageGaps');
    case 'track-used':
      return t('panels:legend.symbols.trackUsed');
    case 'track-low-accuracy':
      return t('panels:legend.symbols.trackLowAccuracy');
    case 'track-excluded-accuracy':
      return t('panels:legend.symbols.trackExcludedAccuracy');
    case 'track-excluded-jump':
      return t('panels:legend.symbols.trackExcludedJump');
    case 'track-outside-window':
      return t('panels:legend.symbols.trackOutsideWindow');
    case 'track-segment-coverage':
      return t('panels:legend.symbols.trackSegmentCoverage');
    case 'track-segment-gap':
      return t('panels:legend.symbols.trackSegmentGap');
    case 'track-segment-over-foot-speed':
      return t('panels:legend.symbols.trackSegmentOverFootSpeed');
    case 'task-created':
      return t('panels:legend.symbols.taskCreated');
    case 'task-active':
      return t('panels:legend.symbols.taskActive');
    case 'task-reported':
      return t('panels:legend.symbols.taskReported');
    case 'task-closed':
      return t('panels:legend.symbols.taskClosed');
    case 'tail':
      return t('panels:legend.symbols.tail');
  }
}

const SWATCH: Record<LegendSymbol, string> = {
  'participant-ok': styles.participantOk ?? '',
  'participant-no-comms': styles.participantNoComms ?? '',
  'participant-lost-contact': styles.participantLostContact ?? '',
  'participant-simulated': styles.participantSimulated ?? '',
  'participant-low-accuracy': styles.participantLowAccuracy ?? '',
  'search-area': styles.searchArea ?? '',
  'reference-point': styles.referencePoint ?? '',
  'coverage-normal': styles.coverageNormal ?? '',
  'coverage-low-accuracy': styles.coverageLowAccuracy ?? '',
  'coverage-gaps': styles.coverageGaps ?? '',
  'track-used': styles.trackUsed ?? '',
  'track-low-accuracy': styles.trackLowAccuracy ?? '',
  'track-excluded-accuracy': styles.trackExcludedAccuracy ?? '',
  'track-excluded-jump': styles.trackExcludedJump ?? '',
  'track-outside-window': styles.trackOutsideWindow ?? '',
  'track-segment-coverage': styles.trackSegmentCoverage ?? '',
  'track-segment-gap': styles.trackSegmentGap ?? '',
  'track-segment-over-foot-speed': styles.trackSegmentOverFootSpeed ?? '',
  'task-created': styles.taskCreated ?? '',
  'task-active': styles.taskActive ?? '',
  'task-reported': styles.taskReported ?? '',
  'task-closed': styles.taskClosed ?? '',
  tail: styles.tail ?? '',
};

/**
 * The layer toggles and the legend (FR-702): one checkbox per layer, switching it on or off
 * independently of the others. A layer that is on shows its symbols; the shapes differ, so the
 * meaning never depends on color alone (NFR-904).
 */
export function LayerLegend() {
  const { t } = useTranslation();
  const legend = useLayerLegend();
  const { setLayerVisible } = useUiActions();
  const rawTracksStatus = useRawTracksSelector((state) => state.status);
  return (
    <fieldset className={styles.legend}>
      <legend className={styles.title}>{t('panels:legend.title')}</legend>
      <ul className={styles.layers}>
        {legend.map((item) => (
          <li key={item.layerId}>
            <label className={styles.toggle}>
              <input
                type="checkbox"
                checked={item.visible}
                onChange={(event) => {
                  setLayerVisible(item.layerId, event.target.checked);
                }}
              />
              {layerLabel(t, item.layerId)}
              {item.isEstimate ? (
                // Coverage is an estimate wherever it is shown (FR-610 AC 1): the toggle itself says so.
                <span className={styles.estimate}>({t('panels:legend.estimate')})</span>
              ) : null}
            </label>
            {item.visible ? (
              <>
                {item.layerId === 'raw-tracks' && rawTracksStatus === 'error' ? (
                  <p className={styles.notice} role="status">
                    {t('panels:legend.rawTracksError')}
                  </p>
                ) : null}
                <ul className={styles.symbols}>
                  {item.symbols.map((symbol) => (
                    <li key={symbol}>
                      <span className={`${styles.swatch} ${SWATCH[symbol]}`} aria-hidden="true" />
                      {symbolLabel(t, symbol)}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
