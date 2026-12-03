import { useEffect, useMemo } from 'react';
import { useNow } from '../../shared/lib/use-now';
import {
  selectCoverageGaps,
  selectCoverageItems,
  selectIncident,
  selectInDistressParticipantIds,
  selectOpenCriticalFindings,
  selectReferencePointIds,
  selectReferencePoints,
  selectTaskCoverageById,
  selectTaskIds,
  selectTeamIds,
  selectTeams,
  selectTasks,
  useIncidentSelector,
  useRawTracksController,
  useSelectedTrackController,
  useSelectedTrackSelector,
  useRawTracksSelector,
  type IncidentState,
  type Participant,
  type RawTracksState,
} from '../incident-state';
import { selectedParticipantId, useUiState } from '../../shared/ui-state/ui-state';
import { referencePointsLayerOf, searchAreaLayerOf } from './model/area-layers';
import { coverageGapsLayerOf, createCoverageLayerBuilder } from './model/coverage-layers';
import { criticalFindingsLayerOf } from './model/critical-findings-layer';
import type { LayerDescriptor, LayerId } from './model/layer-descriptors';
import { LEGEND, type LegendEntry } from './model/legend';
import { createParticipantsLayerBuilder } from './model/participants-layer';
import { createRawTracksLayerBuilder } from './model/raw-tracks-layer';
import { createSelectedTrailBuilder } from './model/selected-trail-layer';
import { createTailsBuilder } from './model/tails';
import { tasksLayerOf } from './model/tasks-layer';

interface ParticipantsInput {
  ids: readonly string[];
  byId: Readonly<Record<string, Participant>>;
}

/** A selector over the two state slices that returns the same object until one of them changes. */
function createInputSelector() {
  let last: ParticipantsInput | undefined;
  return (state: IncidentState): ParticipantsInput => {
    if (last && last.ids === state.participantIds && last.byId === state.participants) return last;
    last = { ids: state.participantIds, byId: state.participants };
    return last;
  };
}

interface RawTracksInput {
  ids: readonly string[];
  byId: RawTracksState['tracksById'];
}

function createRawTracksInputSelector() {
  let last: RawTracksInput | undefined;
  return (state: RawTracksState): RawTracksInput => {
    if (last && last.ids === state.trackIds && last.byId === state.tracksById) return last;
    last = { ids: state.trackIds, byId: state.tracksById };
    return last;
  };
}

type Visibility = Readonly<Record<string, boolean>>;
const selectVisibility = (state: { layerVisibility: Visibility }) => state.layerVisibility;

const isVisible = (visibility: Visibility, entry: LegendEntry) =>
  visibility[entry.layerId] ?? entry.defaultVisible;

const RAW_TRACKS_ENTRY = LEGEND.find((entry) => entry.layerId === 'raw-tracks')!;

/** The layers of the open incident that are switched on, bottom first, as engine-neutral descriptors. They keep their identity while their data does. */
export function useMapLayers(): readonly LayerDescriptor[] {
  const select = useMemo(() => createInputSelector(), []);
  const build = useMemo(() => createParticipantsLayerBuilder(), []);
  const buildTails = useMemo(() => createTailsBuilder(), []);
  // The wall clock: a tail fades and ends two minutes after its last report, even if the participant stopped.
  const now = useNow();
  const selectTracks = useMemo(() => createRawTracksInputSelector(), []);
  const buildRawTracks = useMemo(() => createRawTracksLayerBuilder(), []);
  const input = useIncidentSelector(select);
  const incident = useIncidentSelector(selectIncident);
  const referencePoints = useIncidentSelector(selectReferencePoints);
  const referencePointIds = useIncidentSelector(selectReferencePointIds);
  const buildCoverage = useMemo(() => createCoverageLayerBuilder(), []);
  const coverageItems = useIncidentSelector(selectCoverageItems);
  const coverageGaps = useIncidentSelector(selectCoverageGaps);
  const taskIds = useIncidentSelector(selectTaskIds);
  const tasks = useIncidentSelector(selectTasks);
  const taskCoverageById = useIncidentSelector(selectTaskCoverageById);
  const visibility = useUiState(selectVisibility);
  const selectedId = useUiState((state) => selectedParticipantId(state.selection));
  const rawTracksController = useRawTracksController();
  const rawTracksInput = useRawTracksSelector(selectTracks);
  const rawTracksVisible = isVisible(visibility, RAW_TRACKS_ENTRY);

  // The selected participant's track: loading starts on selection and stops on deselection, another
  // selection or leaving the incident (timers cleared, request aborted).
  const selectedTrack = useSelectedTrackController();
  useEffect(() => {
    selectedTrack.select(incident?.incidentId, selectedId);
    return () => selectedTrack.stop();
  }, [selectedTrack, incident?.incidentId, selectedId]);
  const selectedTrackData = useSelectedTrackSelector((state) =>
    selectedId ? state.tracksById[selectedId] : undefined,
  );
  const buildSelectedTrail = useMemo(() => createSelectedTrailBuilder(), []);
  const selectedLatest = input.byId[selectedId ?? '']?.position;
  const selectedTrailLayer = buildSelectedTrail(
    selectedId,
    selectedTrackData,
    selectedLatest ? [selectedLatest.lon, selectedLatest.lat] : undefined,
  );

  // The toggle owns the raw-tracks polling lifecycle: zero requests while off (ICD-002 §4.2, S3-15 AC 2).
  useEffect(() => {
    rawTracksController.setEnabled(rawTracksVisible, incident?.incidentId);
    return () => {
      rawTracksController.setEnabled(false, undefined);
    };
  }, [rawTracksController, rawTracksVisible, incident?.incidentId]);

  // `build` keeps the previous markers to preserve their identity; for equal input it is idempotent.
  const teams = useIncidentSelector(selectTeams);
  const teamIds = useIncidentSelector(selectTeamIds);
  const inDistressIds = useIncidentSelector(selectInDistressParticipantIds);
  const openCriticalFindings = useIncidentSelector(selectOpenCriticalFindings);
  const leaderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const id of teamIds) {
      const leader = teams[id]?.leaderParticipationId;
      if (leader) ids.add(leader);
    }
    return ids;
  }, [teams, teamIds]);
  const participantsLayer = build(input.ids, input.byId, selectedId, leaderIds, inDistressIds);
  const criticalFindingsLayer = useMemo(
    () => criticalFindingsLayerOf(openCriticalFindings),
    [openCriticalFindings],
  );
  const tailsLayer = buildTails(incident?.incidentId, input.ids, input.byId, now);
  const rawTracksLayer = rawTracksVisible
    ? buildRawTracks(rawTracksInput.ids, rawTracksInput.byId)
    : undefined;
  const searchAreaLayer = useMemo(
    () => (incident ? searchAreaLayerOf(incident) : undefined),
    [incident],
  );
  // No coverage stream (unavailable, or not loaded yet) means no layer: nothing is drawn that the server did not send.
  const coverageLayer = useMemo(
    () => (coverageItems ? buildCoverage(coverageItems) : undefined),
    [buildCoverage, coverageItems],
  );
  const gapsLayer = useMemo(() => coverageGapsLayerOf(coverageGaps), [coverageGaps]);
  const tasksLayer = useMemo(
    () => tasksLayerOf(taskIds, tasks, taskCoverageById),
    [taskIds, tasks, taskCoverageById],
  );
  const referencePointsLayer = useMemo(
    () =>
      incident ? referencePointsLayerOf(incident, referencePoints, referencePointIds) : undefined,
    [incident, referencePoints, referencePointIds],
  );

  return useMemo(() => {
    const byId: Record<LayerId, LayerDescriptor | undefined> = {
      'search-area': searchAreaLayer,
      'coverage-gaps': gapsLayer,
      coverage: coverageLayer,
      tasks: tasksLayer,
      'raw-tracks': rawTracksLayer,
      'reference-points': referencePointsLayer,
      participants: participantsLayer,
      tails: tailsLayer,
    };
    // The legend lists the layers bottom first: that is also the drawing order.
    const base = LEGEND.flatMap((entry) => {
      const layer = byId[entry.layerId];
      const shown = layer && isVisible(visibility, entry) ? [layer] : [];
      // The glowing trail of the selection sits above tracks and tails, below the reference points (design §4.6).
      return entry.layerId === 'reference-points' && selectedTrailLayer
        ? [selectedTrailLayer, ...shown]
        : shown;
    });
    return criticalFindingsLayer ? [...base, criticalFindingsLayer] : base;
  }, [
    searchAreaLayer,
    rawTracksLayer,
    gapsLayer,
    coverageLayer,
    tasksLayer,
    referencePointsLayer,
    participantsLayer,
    tailsLayer,
    selectedTrailLayer,
    criticalFindingsLayer,
    visibility,
  ]);
}

export interface LayerLegendItem extends LegendEntry {
  visible: boolean;
}

/** The legend: every layer with whether it is switched on now (FR-702 AC 2). */
export function useLayerLegend(): readonly LayerLegendItem[] {
  const visibility = useUiState(selectVisibility);
  return useMemo(
    () => LEGEND.map((entry) => ({ ...entry, visible: isVisible(visibility, entry) })),
    [visibility],
  );
}
