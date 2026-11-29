import { useTranslation } from 'react-i18next';
import { Icon, ToolbarButton } from '../../shared/ui';
import { useUiActions, useUiState } from '../../shared/ui-state/ui-state';
import { useHasCapability } from '../auth';
import { selectIncident, useIncidentSelector } from '../incident-state';
import { VIEW_CAPABILITY, VIEW_ICONS, type ViewId } from './incident-views';

export function RailItem({
  view,
  registerItem,
}: {
  view: ViewId;
  registerItem: (view: ViewId, element: HTMLButtonElement | null) => void;
}) {
  const { t } = useTranslation();
  const { toggleView } = useUiActions();
  const open = useUiState((state) => state.panelOpen && state.activeView === view);
  const incident = useIncidentSelector(selectIncident);
  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const capability = VIEW_CAPABILITY[view];
  // Hooks cannot be conditional: the capability of a view without one is always granted.
  const granted = useHasCapability(capability ?? 'c2.view', scopeMode);
  if (capability && !granted) return null;
  return (
    <ToolbarButton
      label={t(`app-shell:incident.rail.${view}`)}
      pressed={open}
      onClick={() => toggleView(view)}
      buttonRef={(element) => registerItem(view, element)}
    >
      <Icon name={VIEW_ICONS[view]} size={24} />
    </ToolbarButton>
  );
}
