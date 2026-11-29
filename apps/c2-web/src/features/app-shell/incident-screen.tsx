import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { documentDirection, GlassPanel } from '../../shared/ui';
import { selectedParticipantId, useUiActions, useUiState } from '../../shared/ui-state/ui-state';
import { readChromePadding } from './chrome-padding';
import { IncidentRail } from './incident-rail';
import { isViewId, type ViewId } from './incident-views';
import { type MapPickTarget } from './incident-panel-views';
import styles from './incident-screen.module.css';
import { MapView } from './map-view';
import { SidePanel } from './side-panel';
import { TopBar } from './top-bar';

type Point = { lat: number; lon: number } | undefined;

/**
 * The incident screen (design §3): the map fills the screen; the rail, the side panel with the active
 * view, and the top strip float over it.
 */
export function IncidentScreen() {
  const { t } = useTranslation();
  const { incidentId = '' } = useParams();
  const { showView, closePanel } = useUiActions();
  const panelOpen = useUiState((state) => state.panelOpen);
  const activeView = useUiState((state) => state.activeView);
  const selectedId = useUiState((state) => selectedParticipantId(state.selection));
  const drawingPolygon = useUiState((state) => state.polygonDraw !== undefined);
  const [pickTarget, setPickTarget] = useState<MapPickTarget>(undefined);
  const [pickedRefLocation, setPickedRefLocation] = useState<Point>(undefined);
  const [pickedLogLocation, setPickedLogLocation] = useState<Point>(undefined);
  const [endSearchRequested, setEndSearchRequested] = useState(false);

  const screenRef = useRef<HTMLElement | null>(null);
  const getChromePadding = useCallback(
    () => readChromePadding(screenRef.current, documentDirection()),
    [],
  );
  const railItems = useRef(new Map<ViewId, HTMLButtonElement>());
  const panelTitle = useRef<HTMLElement | null>(null);
  const registerItem = useCallback((view: ViewId, element: HTMLButtonElement | null) => {
    if (element) railItems.current.set(view, element);
    else railItems.current.delete(view);
  }, []);
  const panelRef = useCallback((element: HTMLElement | null) => {
    panelTitle.current = element;
  }, []);

  // Focus moves into the panel when it opens and back to the rail item when it closes (design §3.1).
  const wasOpen = useRef(panelOpen);
  useEffect(() => {
    if (panelOpen === wasOpen.current) return;
    wasOpen.current = panelOpen;
    if (panelOpen) panelTitle.current?.focus();
    else if (isViewId(activeView)) railItems.current.get(activeView)?.focus();
  }, [panelOpen, activeView]);

  // A newly selected participant shows its details in the Searchers view (FR-704 AC 1). The floating
  // card of S6U-08 takes over this role; until then the panel opens.
  useEffect(() => {
    if (selectedId) showView('searchers');
  }, [selectedId, showView]);

  // Escape collapses the panel, unless a dialog or another floating element owns the key.
  useEffect(() => {
    if (!panelOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      // A map pick or a polygon draw owns Escape first: it cancels that mode, not the panel.
      if (pickTarget !== undefined) {
        setPickTarget(undefined);
        return;
      }
      if (drawingPolygon) return;
      closePanel();
    };
    globalThis.addEventListener('keydown', onKeyDown);
    return () => globalThis.removeEventListener('keydown', onKeyDown);
  }, [panelOpen, closePanel, pickTarget, drawingPolygon]);

  return (
    <section ref={screenRef} className={styles.screen}>
      <div className={styles.map}>
        <MapView
          key={incidentId}
          getChromePadding={getChromePadding}
          onMapClick={
            pickTarget
              ? (point) => {
                  if (pickTarget === 'reference-point') setPickedRefLocation(point);
                  if (pickTarget === 'event-log') setPickedLogLocation(point);
                  setPickTarget(undefined);
                }
              : undefined
          }
        />
      </div>
      <div className={styles.chrome}>
        <GlassPanel
          as="nav"
          blur
          chromeEdge="start"
          className={styles.rail}
          aria-label={t('app-shell:incident.panels')}
        >
          <IncidentRail registerItem={registerItem} />
        </GlassPanel>
        <TopBar />
        <SidePanel
          panelRef={panelRef}
          picking={pickTarget !== undefined || drawingPolygon}
          viewProps={{
            pickTarget,
            onTogglePick: (target) =>
              setPickTarget((current) => (current === target ? undefined : target)),
            pickedRefLocation,
            onClearRefLocation: () => setPickedRefLocation(undefined),
            pickedLogLocation,
            onClearLogLocation: () => setPickedLogLocation(undefined),
            endSearchRequested,
            onDismissEndSearchRequest: () => setEndSearchRequested(false),
            onPromptEndSearch: () => {
              setEndSearchRequested(true);
              showView('overview');
            },
          }}
        />
      </div>
    </section>
  );
}
