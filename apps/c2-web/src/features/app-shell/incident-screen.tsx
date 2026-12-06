import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useIsPhone } from '../../shared/lib/use-is-phone';
import { documentDirection, GlassPanel } from '../../shared/ui';
import {
  participantTarget,
  selectedParticipantId,
  useUiActions,
  useUiState,
} from '../../shared/ui-state/ui-state';
import { readChromePadding } from './chrome-padding';
import { initialViewFor } from './incident-view';
import { CriticalTakeover, InfoToasts } from '../alerts';
import { useIncidentSelector, selectIncident } from '../incident-state';
import { ChatDock } from './chat-dock';
import { DroneWindow } from './drone-window';
import { FloatingParticipantCard, type AnchorPoint } from './floating-card';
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
  const isPhone = useIsPhone();
  const { t } = useTranslation();
  const { incidentId = '' } = useParams();
  const { showView, closePanel, setDroneOpen } = useUiActions();
  const droneOpen = useUiState((state) => state.droneOpen);
  const incidentForView = useIncidentSelector(selectIncident);
  const droneView = useMemo(() => {
    const view = incidentForView ? initialViewFor(incidentForView) : undefined;
    // The window is about 420 px wide, the first view fits 900 px: one zoom level out keeps the area in it.
    return { center: view?.center ?? [0, 0], zoom: (view?.zoom ?? 12) - 1 };
  }, [incidentForView]);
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
  // The map reports where the selected marker is on screen; the floating card moves itself (no renders).
  const cardAnchor = useRef<(point: AnchorPoint) => void>(() => undefined);
  const registerAnchor = useCallback((handler: (point: AnchorPoint) => void) => {
    cardAnchor.current = handler;
  }, []);
  const onSelectedAnchor = useCallback((point: AnchorPoint) => cardAnchor.current(point), []);
  const railItems = useRef(new Map<ViewId, HTMLButtonElement>());
  const panelTitle = useRef<HTMLElement | null>(null);
  const registerItem = useCallback((view: ViewId, element: HTMLButtonElement | null) => {
    if (element) railItems.current.set(view, element);
    else railItems.current.delete(view);
  }, []);
  const panelRef = useCallback((element: HTMLElement | null) => {
    panelTitle.current = element;
  }, []);

  // Closing the drone window returns focus to its top-bar button (design §6).
  const wasDrone = useRef(droneOpen);
  useEffect(() => {
    if (wasDrone.current && !droneOpen) {
      screenRef.current?.querySelector<HTMLButtonElement>('[data-figure="drone"]')?.focus();
    }
    wasDrone.current = droneOpen;
  }, [droneOpen]);

  // Focus moves into the panel when it opens and back to the rail item when it closes (design §3.1).
  const wasOpen = useRef(panelOpen);
  useEffect(() => {
    if (panelOpen === wasOpen.current) return;
    wasOpen.current = panelOpen;
    if (panelOpen) panelTitle.current?.focus();
    else if (isViewId(activeView)) railItems.current.get(activeView)?.focus();
  }, [panelOpen, activeView]);

  // A new selection (map or list) flies the camera to the participant, keeping the tilt (design §4.4).
  const { select: setSelection, focus: requestFocus } = useUiActions();
  useEffect(() => {
    if (selectedId) requestFocus(participantTarget(selectedId));
  }, [selectedId, requestFocus]);

  // Escape collapses the panel, unless a dialog or another floating element owns the key.
  useEffect(() => {
    if (!panelOpen && !selectedId && !droneOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="alertdialog"], [role="dialog"], [role="menu"]')) return;
      // Typing in a field: Escape belongs to the field.
      const target = event.target;
      if (target instanceof HTMLElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName))
        return;
      // A map pick or a polygon draw owns Escape first: it cancels that mode, not the selection or the panel.
      if (pickTarget !== undefined) {
        setPickTarget(undefined);
        return;
      }
      if (drawingPolygon) return;
      // The teaser window closes before the selection and the panel.
      if (droneOpen) {
        setDroneOpen(false);
        return;
      }
      // Then the selection, the topmost floating thing: Escape clears it (card, dimming, trail).
      if (selectedId) {
        setSelection(undefined);
        return;
      }
      closePanel();
    };
    globalThis.addEventListener('keydown', onKeyDown);
    return () => globalThis.removeEventListener('keydown', onKeyDown);
  }, [
    panelOpen,
    closePanel,
    pickTarget,
    drawingPolygon,
    selectedId,
    setSelection,
    droneOpen,
    setDroneOpen,
  ]);

  return (
    <section ref={screenRef} className={styles.screen}>
      <CriticalTakeover />
      <div className={styles.map}>
        <MapView
          key={incidentId}
          getChromePadding={getChromePadding}
          onSelectedAnchor={onSelectedAnchor}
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
          chromeEdge={isPhone ? 'bottom' : 'start'}
          className={styles.rail}
          aria-label={t('app-shell:incident.panels')}
        >
          <IncidentRail registerItem={registerItem} />
        </GlassPanel>
        <TopBar />
        <div className={styles.endStack}>
          {droneOpen ? <DroneWindow center={droneView.center} zoom={droneView.zoom} /> : null}
          <ChatDock />
        </div>
        <FloatingParticipantCard
          registerAnchor={registerAnchor}
          getChromePadding={getChromePadding}
        />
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
        <InfoToasts />
      </div>
    </section>
  );
}
