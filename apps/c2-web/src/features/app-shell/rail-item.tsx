import { useTranslation } from 'react-i18next';
import { formatCount } from '../../shared/lib/format';
import { Icon, ToolbarButton } from '../../shared/ui';
import { useUiActions, useUiState } from '../../shared/ui-state/ui-state';
import { useHasCapability } from '../auth';
import {
  selectIncident,
  selectOpenCriticalAlerts,
  selectOpenWarnings,
  useIncidentSelector,
} from '../incident-state';
import { VIEW_CAPABILITY, VIEW_ICONS, type ViewId } from './incident-views';
import styles from './rail-item.module.css';

export function RailItem({
  view,
  registerItem,
}: {
  view: ViewId;
  registerItem: (view: ViewId, element: HTMLButtonElement | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const { toggleView } = useUiActions();
  const open = useUiState((state) => state.panelOpen && state.activeView === view);
  const incident = useIncidentSelector(selectIncident);
  const openWarnings = useIncidentSelector(selectOpenWarnings);
  const openCritical = useIncidentSelector(selectOpenCriticalAlerts);
  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const capability = VIEW_CAPABILITY[view];
  // Hooks cannot be conditional: the capability of a view without one is always granted.
  const granted = useHasCapability(capability ?? 'c2.view', scopeMode);
  if (capability && !granted) return null;

  const badgeCount = view === 'alerts' ? openWarnings.length + openCritical.length : 0;
  const badgeClassName =
    openCritical.length > 0 ? `${styles.badge} ${styles.badgeCritical}` : styles.badge;

  return (
    <ToolbarButton
      label={t(`app-shell:incident.rail.${view}`)}
      pressed={open}
      onClick={() => toggleView(view)}
      buttonRef={(element) => registerItem(view, element)}
    >
      <span className={styles.iconWrap}>
        <Icon name={VIEW_ICONS[view]} size={24} />
        {badgeCount > 0 ? (
          <span className={badgeClassName} aria-hidden="true">
            {formatCount(badgeCount, i18n.language)}
          </span>
        ) : null}
      </span>
    </ToolbarButton>
  );
}
