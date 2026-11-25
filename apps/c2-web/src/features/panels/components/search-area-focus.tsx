import { useTranslation } from 'react-i18next';
import { SEARCH_AREA_TARGET, useUiActions } from '../../../shared/ui-state/ui-state';
import styles from './search-area-focus.module.css';

/** Frames the whole search area on the map (FR-711). */
export function SearchAreaFocus() {
  const { t } = useTranslation();
  const { focus } = useUiActions();
  return (
    <button
      type="button"
      className={styles.button}
      onClick={() => {
        focus(SEARCH_AREA_TARGET);
      }}
    >
      {t('panels:focus.searchArea')}
    </button>
  );
}
