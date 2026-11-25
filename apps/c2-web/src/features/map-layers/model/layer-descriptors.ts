/**
 * Engine-neutral descriptors of the map layers (ADR-0009, conventions §5 rule 2): plain data that a
 * renderer turns into pixels. No function or type of a map library appears here, and colors are
 * design token names, never literals.
 */

/** How a marker is drawn. The shape carries the meaning too, so it never depends on color alone (NFR-904). */
export type MarkerShape = 'dot' | 'ring' | 'cross' | 'diamond';

/** Layer ids, in drawing order from the bottom (FR-702). They are also the keys of the layer visibility. */
export const LAYER_IDS = ['search-area', 'reference-points', 'participants'] as const;
export type LayerId = (typeof LAYER_IDS)[number];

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
  /** The participant selected in the list or on the map: drawn with a highlight ring. */
  isSelected: boolean;
  /** Reported horizontal accuracy in metres, present only when the server flags it as low (FR-512). */
  lowAccuracyM: number | undefined;
}

export interface ParticipantsLayerDescriptor {
  kind: 'participants';
  id: 'participants';
  markers: readonly ParticipantMarker[];
}

interface ReferencePointMarker {
  id: string;
  position: readonly [lon: number, lat: number];
  shape: MarkerShape;
  colorToken: string;
}

/** Reference points (FR-702); only the primary reference point of the incident exists in Sprint 1. */
export interface ReferencePointsLayerDescriptor {
  kind: 'reference-points';
  id: 'reference-points';
  points: readonly ReferencePointMarker[];
}

/** The search area as closed rings of `[lon, lat]` (the outline of the geometry the server sends, ICD-002 section 5.5). */
export interface SearchAreaLayerDescriptor {
  kind: 'search-area';
  id: 'search-area';
  rings: readonly (readonly (readonly [lon: number, lat: number])[])[];
  colorToken: string;
}

/** Grows with each layer (tasks, coverage, gaps later). */
export type LayerDescriptor =
  | SearchAreaLayerDescriptor
  | ReferencePointsLayerDescriptor
  | ParticipantsLayerDescriptor;
