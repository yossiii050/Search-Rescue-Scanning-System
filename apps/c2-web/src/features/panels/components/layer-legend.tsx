import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useUiActions } from '../../../shared/ui-state/ui-state';
import { useLayerLegend, type LayerId, type LegendSymbol } from '../../map-layers';
import styles from './layer-legend.module.css';

function layerLabel(t: TFunction, layerId: LayerId): string {
  switch (layerId) {
    case 'search-area':
      return t('panels:legend.layers.searchArea');
    case 'reference-points':
      return t('panels:legend.layers.referencePoints');
    case 'participants':
      return t('panels:legend.layers.participants');
    case 'coverage':
      return t('panels:legend.layers.coverage');
    case 'coverage-gaps':
      return t('panels:legend.layers.coverageGaps');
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
              <ul className={styles.symbols}>
                {item.symbols.map((symbol) => (
                  <li key={symbol}>
                    <span className={`${styles.swatch} ${SWATCH[symbol]}`} aria-hidden="true" />
                    {symbolLabel(t, symbol)}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
