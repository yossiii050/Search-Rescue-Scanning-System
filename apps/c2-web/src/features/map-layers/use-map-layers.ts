import { useMemo } from 'react';
import { useIncidentSelector, type IncidentState, type Participant } from '../incident-state';
import type { LayerDescriptor } from './model/layer-descriptors';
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

/** The layers of the open incident, as engine-neutral descriptors. They keep their identity while their data does. */
export function useMapLayers(): readonly LayerDescriptor[] {
  const select = useMemo(() => createInputSelector(), []);
  const build = useMemo(() => createParticipantsLayerBuilder(), []);
  const input = useIncidentSelector(select);
  // `build` keeps the previous markers to preserve their identity; for equal input it is idempotent.
  const participantsLayer = build(input.ids, input.byId);
  return useMemo(() => [participantsLayer], [participantsLayer]);
}
