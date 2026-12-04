import type { RoleCode } from './role-badges';
/**
 * Engine-neutral descriptors of the map layers (ADR-0009, conventions §5 rule 2): plain data that a
 * renderer turns into pixels. No function or type of a map library appears here, and colors are
 * design token names, never literals.
 */

/** How a marker is drawn. The shape carries the meaning too, so it never depends on color alone (NFR-904). */
export type MarkerShape = 'dot' | 'ring' | 'cross' | 'diamond' | 'square' | 'triangle';

/** Layer ids, in drawing order from the bottom (FR-702). They are also the keys of the layer visibility. */
export const LAYER_IDS = [
  'search-area',
  'raw-tracks',
  'coverage-gaps',
  'coverage',
  'tasks',
  'tails',
  'reference-points',
  'participants',
] as const;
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
  /** Role badges drawn beside the marker: at most two, in order (design §4.3). */
  badges: readonly RoleCode[];
  /** More roles than fit: a small "+" is drawn after the badges. */
  badgesMore: number;
  /**
   * Faded while another participant is selected (design §4.4): only markers with normal communication,
   * never No comms, Lost contact, or In distress, so a searcher in trouble is never dimmed.
   */
  dimmed: boolean;
  /** Participant has an open SOS alert (FR-808, ui-direction.md §3.9): drawn with a pulsing red ring, never dimmed. */
  inDistress?: boolean;
}

/** One piece of a movement tail: the newer point is `to`; `alpha` fades toward the oldest (design §4.5). */
export interface TailSegment {
  from: readonly [lon: number, lat: number];
  to: readonly [lon: number, lat: number];
  alpha: number;
}

/** Movement tails of all participants: the recent movement of each, bounded in time and count. */
export interface TailsLayerDescriptor {
  kind: 'tails';
  id: 'tails';
  segments: readonly TailSegment[];
}

/**
 * The glowing track of the selected participant (design §4.4 item 2): reports the track marks as used
 * or low-accuracy, from the incident start to the latest known position. Not a toggle: it exists while
 * a participant is selected.
 */
export interface SelectedTrailLayerDescriptor {
  kind: 'selected-trail';
  id: 'selected-trail';
  participationId: string;
  /** WGS 84 `[lon, lat]` in time order; ends at the latest known position. */
  path: readonly (readonly [lon: number, lat: number])[];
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
  /** Open-catalog reference point type code (e.g. `ipp`, `pls`, `lkp`, FR-205, FR-206 AC 1). */
  type?: string;
  /** Whether this is the incident's primary reference point (moving it moves the search area). */
  isPrimary?: boolean;
}

/** Reference points (FR-702, FR-205, FR-206). */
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
  /** Center `[lon, lat]` and radius in metres when the search area is a circle (for drag-editing handle, FR-707). */
  center?: readonly [lon: number, lat: number];
  radiusM?: number;
}

/** One ring of a polygon, closed, as `[lon, lat]`. The first ring of a polygon is its outline, the others are holes. */
export type PolygonRings = readonly (readonly (readonly [lon: number, lat: number])[])[];

/** One polygon of a coverage item (a `MultiPolygon` item gives one per part). */
export interface CoveragePolygon {
  /** itemId of the coverage item the polygon belongs to. */
  id: string;
  rings: PolygonRings;
}

/**
 * The coverage of one participation, split by quality (FR-605). A group keeps its identity (and so do its arrays)
 * while its items do not change, so the renderer redraws only the participations whose coverage changed.
 */
export interface CoverageGroup {
  /** participationId */
  id: string;
  normal: readonly CoveragePolygon[];
  /** Coverage from reports between the low-accuracy and the rejection threshold: counted, but drawn distinctly (FR-605 AC 1). */
  lowAccuracy: readonly CoveragePolygon[];
}

/**
 * The swept area (FR-601): an estimate, never proof that an area was searched (FR-610). Overlapping polygons are drawn as one area, so
 * overlap never looks like more coverage (FR-608: it is counted once).
 */
export interface CoverageLayerDescriptor {
  kind: 'coverage';
  id: 'coverage';
  groups: readonly CoverageGroup[];
  normalColorToken: string;
  lowAccuracyColorToken: string;
}

/** The part of the search area that is not covered yet (FR-614), as computed by the server (ICD-002 section 5.7). An estimate too. */
export interface CoverageGapsLayerDescriptor {
  kind: 'coverage-gaps';
  id: 'coverage-gaps';
  polygons: readonly PolygonRings[];
  colorToken: string;
}

/** Line pattern for raw-track segments so meaning never relies on color alone (NFR-904). */
export type RawTrackDashStyle = 'solid' | 'long-dash' | 'short-dash' | 'dot-dash';

export interface RawTrackPointDescriptor {
  position: readonly [lon: number, lat: number];
  shape: MarkerShape;
  colorToken: string;
  /** Raw status code from ICD-002 §4.2 (`used`, `low-accuracy`, `excluded-accuracy`, `excluded-jump`, `outside-window`, or future open-catalog codes). */
  status: string;
}

export interface RawTrackSegmentDescriptor {
  from: readonly [lon: number, lat: number];
  to: readonly [lon: number, lat: number];
  dashStyle: RawTrackDashStyle;
  colorToken: string;
  /** Raw segment status code from ICD-002 §4.2 (`coverage`, `gap`, `over-foot-speed`, or future open-catalog codes). */
  kind: string;
}

export interface ParticipantRawTrackDescriptor {
  participationId: string;
  points: readonly RawTrackPointDescriptor[];
  segments: readonly RawTrackSegmentDescriptor[];
}

/** On-demand raw tracks with excluded points and flagged segments (FR-611, FR-603 AC 3, FR-604 AC 2). */
export interface RawTracksLayerDescriptor {
  kind: 'raw-tracks';
  id: 'raw-tracks';
  tracks: readonly ParticipantRawTrackDescriptor[];
}

/** One area task drawn on the map (S6-25, FR-401, FR-608). */
export interface TaskAreaDescriptor {
  readonly taskId: string;
  readonly name: string;
  readonly state: string;
  readonly rings: PolygonRings;
  readonly colorToken: string;
  /** Centroid `[lon, lat]` of the exterior ring where the task label is drawn. */
  readonly labelPosition: readonly [lon: number, lat: number];
  /** Per-task covered percentage (0-100) from the coverage read model, or `undefined` when unavailable. */
  readonly coveredPct: number | undefined;
}

/** Task polygons colored by state with per-task coverage % labels (S6-25, FR-401, FR-608). */
export interface TasksLayerDescriptor {
  kind: 'tasks';
  id: 'tasks';
  tasks: readonly TaskAreaDescriptor[];
}

/** Open Critical finding alert marker drawn as a red diamond on the map (FR-810, ui-direction.md §3.9). */
export interface CriticalFindingMarker {
  readonly alertId: string;
  readonly position: readonly [lon: number, lat: number];
  readonly shape: 'diamond';
  readonly colorToken: string;
}

/** Open Critical findings on the map; never dimmed by selection. */
export interface CriticalFindingsLayerDescriptor {
  kind: 'critical-findings';
  id: 'critical-findings';
  markers: readonly CriticalFindingMarker[];
}

/** Engine-neutral operational map layers. */
export type LayerDescriptor =
  | SearchAreaLayerDescriptor
  | RawTracksLayerDescriptor
  | CoverageGapsLayerDescriptor
  | CoverageLayerDescriptor
  | TasksLayerDescriptor
  | TailsLayerDescriptor
  | SelectedTrailLayerDescriptor
  | ReferencePointsLayerDescriptor
  | ParticipantsLayerDescriptor
  | CriticalFindingsLayerDescriptor;
