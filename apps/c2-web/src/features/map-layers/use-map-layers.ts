import { useMemo } from 'react';
import {
  selectCoverageGaps,
  selectCoverageItems,
  selectIncident,
  useIncidentSelector,
  type IncidentState,
  type Participant,
} from '../incident-state';
import { selectedParticipantId, useUiState } from '../../shared/ui-state/ui-state';
import { referencePointsLayerOf, searchAreaLayerOf } from './model/area-layers';
import { coverageGapsLayerOf, createCoverageLayerBuilder } from './model/coverage-layers';
import type { LayerDescriptor, LayerId } from './model/layer-descriptors';
import { LEGEND, type LegendEntry } from './model/legend';
import { createParticipantsLayerBuilder } from './model/participants-layer';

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

type Visibility = Readonly<Record<string, boolean>>;
const selectVisibility = (state: { layerVisibility: Visibility }) => state.layerVisibility;

const isVisible = (visibility: Visibility, entry: LegendEntry) =>
  visibility[entry.layerId] ?? entry.defaultVisible;

/** The layers of the open incident that are switched on, bottom first, as engine-neutral descriptors. They keep their identity while their data does. */
export function useMapLayers(): readonly LayerDescriptor[] {
  const select = useMemo(() => createInputSelector(), []);
  const build = useMemo(() => createParticipantsLayerBuilder(), []);
  const input = useIncidentSelector(select);
  const incident = useIncidentSelector(selectIncident);
  const buildCoverage = useMemo(() => createCoverageLayerBuilder(), []);
  const coverageItems = useIncidentSelector(selectCoverageItems);
  const coverageGaps = useIncidentSelector(selectCoverageGaps);
  const visibility = useUiState(selectVisibility);
  const selectedId = useUiState((state) => selectedParticipantId(state.selection));
  // `build` keeps the previous markers to preserve their identity; for equal input it is idempotent.
  const participantsLayer = build(input.ids, input.byId, selectedId);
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
  const referencePointsLayer = useMemo(
    () => (incident ? referencePointsLayerOf(incident) : undefined),
    [incident],
  );

  return useMemo(() => {
    const byId: Record<LayerId, LayerDescriptor | undefined> = {
      'search-area': searchAreaLayer,
      'coverage-gaps': gapsLayer,
      coverage: coverageLayer,
      'reference-points': referencePointsLayer,
      participants: participantsLayer,
    };
    // The legend lists the layers bottom first: that is also the drawing order.
    return LEGEND.flatMap((entry) => {
      const layer = byId[entry.layerId];
      return layer && isVisible(visibility, entry) ? [layer] : [];
    });
  }, [
    searchAreaLayer,
    gapsLayer,
    coverageLayer,
    referencePointsLayer,
    participantsLayer,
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
