import type { Clock } from '../../shared/lib/clock';
import {
  createRawTracksStore,
  type RawTracksClient,
  type RawTracksStore,
} from './create-raw-tracks-store';

export interface SelectedTrackStore {
  readonly store: RawTracksStore['store'];
  /**
   * Follow the track of one participation (the selected participant) of an incident. A new selection
   * restarts loading; `undefined` stops it: timers cleared, the request aborted, the state emptied.
   */
  select(incidentId: string | undefined, participationId: string | undefined): void;
  stop(): void;
}

/**
 * The track of the selected participant, loaded with the existing tracks client (`participationId`
 * filter) at the cadence of the raw-track view (ICD-002 §4.2): a full load, an incremental refresh every
 * 10 s, a full reload every 60 s. It is built on the raw-track store, so the loading rules are the same.
 */
export function createSelectedTrackStore(options: {
  client: RawTracksClient | undefined;
  clock: Clock;
}): SelectedTrackStore {
  const { client, clock } = options;
  let followed: string | undefined;
  let followedIncident: string | undefined;
  const filtered: RawTracksClient | undefined = client && {
    getTracks: (incidentId, query, requestOptions) =>
      client.getTracks(
        incidentId,
        { ...query, ...(followed ? { participationId: [followed] } : {}) },
        requestOptions,
      ),
  };
  const inner = createRawTracksStore({ client: filtered, clock });

  const stop = () => {
    followed = undefined;
    followedIncident = undefined;
    inner.stop();
    inner.clear();
  };

  return {
    store: inner.store,
    select(incidentId, participationId) {
      if (!incidentId || !participationId) {
        if (followed !== undefined) stop();
        return;
      }
      if (followed === participationId && followedIncident === incidentId) return;
      followed = participationId;
      followedIncident = incidentId;
      // A new participant starts from nothing: the previous trail must never show for the next one.
      inner.stop();
      inner.clear();
      inner.setEnabled(true, incidentId);
    },
    stop,
  };
}
