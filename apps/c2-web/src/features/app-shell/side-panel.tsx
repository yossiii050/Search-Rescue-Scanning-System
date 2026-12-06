import { useTranslation } from 'react-i18next';
import { useIsPhone } from '../../shared/lib/use-is-phone';
import { CrossFade, GlassPanel, IconButton, SlideIn } from '../../shared/ui';
import { useUiActions, useUiState } from '../../shared/ui-state/ui-state';
import { PanelView, type PanelViewProps } from './incident-panel-views';
import { isViewId } from './incident-views';
import styles from './incident-screen.module.css';

export interface SidePanelProps {
  viewProps: Omit<PanelViewProps, 'view'>;
  /** A map pick or a polygon draw is waiting for a click on the map. */
  picking: boolean;
  panelRef: (element: HTMLElement | null) => void;
}

/** The glass side panel (design §3.2): the active view, a title, a collapse button, the pick hint. */
export function SidePanel({ viewProps, picking, panelRef }: SidePanelProps) {
  const { t } = useTranslation();
  const { closePanel } = useUiActions();
  const open = useUiState((state) => state.panelOpen);
  const active = useUiState((state) => state.activeView);
  const view = isViewId(active) ? active : undefined;
  const isPhone = useIsPhone();
  return (
    <SlideIn open={open && view !== undefined} from="start" className={styles.panelSlot}>
      {view ? (
        <GlassPanel
          as="aside"
          blur
          chromeEdge={isPhone ? 'bottom' : 'start'}
          className={styles.panel}
          aria-label={t(`app-shell:incident.rail.${view}`)}
        >
          <header className={styles.panelHeader}>
            <h2 className={styles.panelTitle} tabIndex={-1} ref={panelRef}>
              {t(`app-shell:incident.rail.${view}`)}
            </h2>
            <IconButton
              icon="chevron-start"
              label={t('app-shell:incident.panel.collapse')}
              onClick={closePanel}
            />
          </header>
          {picking ? (
            <p className={styles.pickHint} role="status">
              {t('app-shell:incident.panel.pickOnMap')}
            </p>
          ) : null}
          <CrossFade viewKey={view} className={styles.panelBody}>
            <PanelView view={view} {...viewProps} />
          </CrossFade>
        </GlassPanel>
      ) : null}
    </SlideIn>
  );
}
