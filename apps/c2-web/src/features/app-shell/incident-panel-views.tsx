import { useState } from 'react';
import { AlertsPanel } from '../alerts';
import { EventLogPanel } from '../event-log';
import { IncidentDetailsPanel, IncidentLifecyclePanel, ReferencePointsPanel } from '../incidents';
import {
  CommanderSummary,
  CoverageSummary,
  LayerLegend,
  ParticipantDetails,
  ParticipantList,
  SearchAreaFocus,
  SubjectsPanel,
} from '../panels';
import { TasksPanel } from '../tasks';
import { TeamsPanel } from '../teams';
import type { ViewId } from './incident-views';

export type MapPickTarget = 'reference-point' | 'event-log' | undefined;

export interface PanelViewProps {
  view: ViewId;
  pickTarget: MapPickTarget;
  onTogglePick: (target: Exclude<MapPickTarget, undefined>) => void;
  pickedRefLocation: { lat: number; lon: number } | undefined;
  onClearRefLocation: () => void;
  pickedLogLocation: { lat: number; lon: number } | undefined;
  onClearLogLocation: () => void;
  endSearchRequested: boolean;
  onDismissEndSearchRequest: () => void;
  onPromptEndSearch: () => void;
}

/** The content of one view of the side panel: the existing panels, unchanged inside (design §3.1). */
export function PanelView(props: PanelViewProps) {
  // Once an end of search moved the incident controls up, they stay there while the overview is open, so that the panel
  // and its error do not jump away from the user.
  const [controlsMoved, setControlsMoved] = useState(false);
  const controlsFirst = props.view === 'overview' && (controlsMoved || props.endSearchRequested);
  if (controlsFirst !== controlsMoved) setControlsMoved(controlsFirst);
  switch (props.view) {
    case 'overview': {
      const lifecycle = (
        <IncidentLifecyclePanel
          key="lifecycle"
          endSearchRequested={props.endSearchRequested}
          onDismissEndSearchRequest={props.onDismissEndSearchRequest}
        />
      );
      // The commander's figures come first (FR-706); the incident controls move up when an end of search is asked for.
      const figures = [<CommanderSummary key="commander" />, <CoverageSummary key="coverage" />];
      return (
        <>
          {controlsFirst ? [lifecycle, ...figures] : [...figures, lifecycle]}
          <IncidentDetailsPanel />
        </>
      );
    }
    case 'searchers': {
      return (
        <>
          <ParticipantDetails />
          <ParticipantList />
        </>
      );
    }
    case 'teams': {
      return <TeamsPanel />;
    }
    case 'tasks': {
      return <TasksPanel />;
    }
    case 'alerts': {
      return <AlertsPanel />;
    }
    case 'subjects': {
      return <SubjectsPanel onPromptEndSearch={props.onPromptEndSearch} />;
    }
    case 'log': {
      return (
        <EventLogPanel
          pickedLocation={props.pickedLogLocation}
          pickingOnMap={props.pickTarget === 'event-log'}
          onTogglePickOnMap={() => props.onTogglePick('event-log')}
          onClearPickedLocation={props.onClearLogLocation}
        />
      );
    }
    case 'places': {
      return (
        <>
          <ReferencePointsPanel
            pickedLocation={props.pickedRefLocation}
            pickingOnMap={props.pickTarget === 'reference-point'}
            onTogglePickOnMap={() => props.onTogglePick('reference-point')}
            onClearPickedLocation={props.onClearRefLocation}
          />
          <SearchAreaFocus />
        </>
      );
    }
    case 'layers': {
      return <LayerLegend />;
    }
  }
}
