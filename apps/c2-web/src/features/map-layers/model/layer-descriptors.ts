/**
 * Engine-neutral descriptors of the map layers (ADR-0009, conventions §5 rule 2): plain data that a
 * renderer turns into pixels. No function or type of a map library appears here, and colors are
 * design token names, never literals.
 */

/** How a marker is drawn. The shape carries the meaning too, so it never depends on color alone (NFR-904). */
export type MarkerShape = 'dot' | 'ring' | 'cross';

export interface ParticipantMarker {
  /** participationId */
  id: string;
  /** WGS 84 `[lon, lat]`: the latest position received, never an estimate (FR-703 AC 2). */
  position: readonly [lon: number, lat: number];
  shape: MarkerShape;
  /** Design token name of the marker color, for example `--map-participant-ok`. */
  colorToken: string;
  /** Simulated participants get a second outline (FR-308 AC 3). */
  isSimulated: boolean;
  /** Horizontal accuracy in metres, present only when it is worse than the low-accuracy threshold (FR-512). */
  lowAccuracyM: number | undefined;
}

export interface ParticipantsLayerDescriptor {
  kind: 'participants';
  id: 'participants';
  markers: readonly ParticipantMarker[];
}

/** Grows with each layer (search area and reference points in S1-09, coverage later). */
export type LayerDescriptor = ParticipantsLayerDescriptor;
