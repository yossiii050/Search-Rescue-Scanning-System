import {
  IconLayer,
  LineLayer,
  PathLayer,
  ScatterplotLayer,
  SolidPolygonLayer,
  TextLayer,
} from '@deck.gl/layers';
import type { Layer } from '@deck.gl/core';
import type {
  CoverageGapsLayerDescriptor,
  CoverageGroup,
  CoverageLayerDescriptor,
  CoveragePolygon,
  CriticalFindingMarker,
  CriticalFindingsLayerDescriptor,
  ParticipantMarker,
  PolygonRings,
  ParticipantRawTrackDescriptor,
  TailsLayerDescriptor,
  ParticipantsLayerDescriptor,
  RawTrackDashStyle,
  RawTrackPointDescriptor,
  RawTrackSegmentDescriptor,
  RawTracksLayerDescriptor,
  ReferencePointsLayerDescriptor,
  SearchAreaLayerDescriptor,
  TaskAreaDescriptor,
  TasksLayerDescriptor,
} from '../../map-layers';
import type { Rgba } from '../../../shared/styles/token-color';
import type { IconAtlas } from './icon-atlas';
import { ROLE_COLOR_TOKEN } from '../../map-layers';

export interface DistressPulse {
  readonly radiusPx: number;
  readonly alpha: number;
}

const DISTRESS_STEADY_RADIUS_PX = 24;
const DISTRESS_MIN_RADIUS_PX = 20;
const DISTRESS_MAX_EXTRA_PX = 8;
const DISTRESS_MIN_ALPHA = 110;

/**
 * Computes the In distress ring radius and opacity for 1 Hz pulsing (ui-direction.md §3.9).
 * Under reduced motion returns a steady ring (S7-24 AC 3, WCAG 2.3.1).
 */
export function distressPulseState(nowMs: number, reducedMotion: boolean): DistressPulse {
  if (reducedMotion) return { radiusPx: DISTRESS_STEADY_RADIUS_PX, alpha: 255 };
  const phase = (((nowMs % 1000) + 1000) % 1000) / 1000;
  const wave = 0.5 + 0.5 * Math.sin(phase * 2 * Math.PI);
  return {
    radiusPx: DISTRESS_MIN_RADIUS_PX + Math.round(wave * DISTRESS_MAX_EXTRA_PX),
    alpha: Math.round(DISTRESS_MIN_ALPHA + wave * (255 - DISTRESS_MIN_ALPHA)),
  };
}

export interface DeckLayerInput {
  descriptor: ParticipantsLayerDescriptor;
  /** Where each marker is drawn now (the animated position), by id. */
  positions: ReadonlyMap<string, readonly [number, number]>;
  /** Resolves a design token name to numeric RGBA (conventions §5 rule 8). */
  color: (token: string) => Rgba;
  atlas: IconAtlas;
  /** Height of the terrain at a position, in metres as drawn (exaggeration included); 0 where it is not known yet. */
  elevation: (lon: number, lat: number) => number;
  /** Opacity of markers faded while another participant is selected (`--dim-unselected`); 1 when not given. */
  dimOpacity?: number;
  /** Length of the fade in milliseconds (`--duration-base`; 0 under reduced motion). */
  fadeMs?: number;
  /** Current In distress ring radius & alpha (1 Hz pulse, steady under reduced motion). */
  distressPulse?: DistressPulse;
}

interface Drawn {
  marker: ParticipantMarker;
  position: [number, number, number];
}

const MARKER_SIZE_PX = 22;
const SIMULATED_RING_RADIUS_PX = 14;
const SELECTED_RING_RADIUS_PX = 20;
const BADGE_SIZE_PX = 16;
/** Badges sit beside the marker, on the upper right, side by side. */
const BADGE_OFFSET_X_PX = 18;
const BADGE_STEP_PX = 15;
const BADGE_OFFSET_Y_PX = -12;

interface DrawnBadge {
  position: [number, number, number];
  icon: string;
  colorToken: string;
  offset: [number, number];
  dimmed: boolean;
}

const withAlpha = ([r, g, b]: Rgba, alpha: number): Rgba => [r, g, b, alpha];

/**
 * deck.gl layers of the participants descriptor. A marker is drawn in up to three layers: its
 * accuracy circle when the accuracy is low (FR-512), an outer ring when it is simulated, and its
 * shape and color for the communication status (FR-703 AC 3).
 */
export function buildParticipantLayers({
  descriptor,
  positions,
  color,
  atlas,
  elevation,
  dimOpacity = 1,
  fadeMs = 0,
  distressPulse = { radiusPx: DISTRESS_STEADY_RADIUS_PX, alpha: 255 },
}: DeckLayerInput): Layer[] {
  // A dimmed marker keeps its color and fades in alpha only: never hidden (NFR-904).
  const faded = (rgba: Rgba, dimmed: boolean): Rgba =>
    dimmed ? [rgba[0], rgba[1], rgba[2], Math.round(rgba[3] * dimOpacity)] : rgba;
  const fade = fadeMs > 0 ? { transitions: { getColor: fadeMs } } : {};
  const drawn: Drawn[] = descriptor.markers.flatMap((marker) => {
    const position = positions.get(marker.id);
    // The marker is put on the terrain surface; at height 0 it would sink into the relief in a tilted view.
    return position
      ? [
          {
            marker,
            position: [position[0], position[1], elevation(position[0], position[1])] as [
              number,
              number,
              number,
            ],
          },
        ]
      : [];
  });
  const getPosition = (d: Drawn) => d.position;

  return [
    new ScatterplotLayer<Drawn>({
      id: 'participants-accuracy',
      data: drawn.filter((d) => d.marker.lowAccuracyM !== undefined),
      getPosition,
      getRadius: (d) => d.marker.lowAccuracyM ?? 0,
      radiusUnits: 'meters',
      filled: true,
      stroked: true,
      getFillColor: withAlpha(color('--map-accuracy'), 36),
      getLineColor: withAlpha(color('--map-accuracy'), 170),
      getLineWidth: 1,
      lineWidthUnits: 'pixels',
    }),
    new ScatterplotLayer<Drawn>({
      id: 'participants-simulated',
      data: drawn.filter((d) => d.marker.isSimulated),
      getPosition,
      getRadius: SIMULATED_RING_RADIUS_PX,
      radiusUnits: 'pixels',
      filled: false,
      stroked: true,
      getLineColor: (d) => faded(color('--map-participant-simulated'), d.marker.dimmed),
      ...fade,
      getLineWidth: 2,
      lineWidthUnits: 'pixels',
    }),
    new ScatterplotLayer<Drawn>({
      id: 'participants-selected',
      data: drawn.filter((d) => d.marker.isSelected),
      getPosition,
      getRadius: SELECTED_RING_RADIUS_PX,
      radiusUnits: 'pixels',
      filled: false,
      stroked: true,
      getLineColor: color('--map-selected'),
      getLineWidth: 3,
      lineWidthUnits: 'pixels',
    }),
    new ScatterplotLayer<Drawn>({
      id: 'participants-distress',
      pickable: true,
      data: drawn.filter((d) => d.marker.inDistress === true),
      getPosition,
      getRadius: distressPulse.radiusPx,
      radiusUnits: 'pixels',
      filled: false,
      stroked: true,
      // Never dimmed by selection (ui-direction.md §4.4, S7-24 AC 2).
      getLineColor: withAlpha(color('--alert-critical'), distressPulse.alpha),
      getLineWidth: 3,
      lineWidthUnits: 'pixels',
      parameters: { depthCompare: 'always' as const },
    }),
    new IconLayer<DrawnBadge>({
      id: 'participants-badges',
      data: drawn.flatMap((d): DrawnBadge[] => {
        const items: DrawnBadge[] = d.marker.badges.map((role, index) => ({
          position: d.position,
          icon: `badge-${role}`,
          colorToken: ROLE_COLOR_TOKEN[role],
          offset: [BADGE_OFFSET_X_PX + index * BADGE_STEP_PX, BADGE_OFFSET_Y_PX],
          dimmed: d.marker.dimmed,
        }));
        if (d.marker.badgesMore > 0)
          items.push({
            position: d.position,
            icon: 'badge-more',
            colorToken: '--role-command',
            offset: [BADGE_OFFSET_X_PX + d.marker.badges.length * BADGE_STEP_PX, BADGE_OFFSET_Y_PX],
            dimmed: d.marker.dimmed,
          });
        return items;
      }),
      getPosition: (b) => b.position,
      getIcon: (b) => b.icon,
      getColor: (b) => faded(color(b.colorToken), b.dimmed),
      ...fade,
      getPixelOffset: (b) => b.offset,
      getSize: BADGE_SIZE_PX,
      sizeUnits: 'pixels',
      iconAtlas: atlas.url,
      iconMapping: atlas.mapping,
      parameters: { depthCompare: 'always' as const },
    }),
    new IconLayer<Drawn>({
      id: 'participants-markers',
      pickable: true,
      data: drawn,
      getPosition,
      getIcon: (d) => d.marker.shape,
      getColor: (d) => faded(color(d.marker.colorToken), d.marker.dimmed),
      ...fade,
      getSize: MARKER_SIZE_PX,
      sizeUnits: 'pixels',
      iconAtlas: atlas.url,
      iconMapping: atlas.mapping,
    }),
  ];
}

interface DrawnFinding {
  marker: CriticalFindingMarker;
  position: [number, number, number];
}

const CRITICAL_FINDING_SIZE_PX = 26;

/** Open Critical finding markers drawn as red diamonds above participants (FR-810, ui-direction.md §3.9). */
export function buildCriticalFindingsLayers(
  descriptor: CriticalFindingsLayerDescriptor,
  { color, atlas, elevation }: IconLayerInput,
): Layer[] {
  if (descriptor.markers.length === 0) return [];
  const data: DrawnFinding[] = descriptor.markers.map((marker) => ({
    marker,
    position: [
      marker.position[0],
      marker.position[1],
      elevation(marker.position[0], marker.position[1]),
    ],
  }));
  return [
    new IconLayer<DrawnFinding>({
      id: 'critical-findings-markers',
      pickable: true,
      data,
      getPosition: (d) => d.position,
      getIcon: (d) => d.marker.shape,
      getColor: (d) => color(d.marker.colorToken),
      getSize: CRITICAL_FINDING_SIZE_PX,
      sizeUnits: 'pixels',
      iconAtlas: atlas.url,
      iconMapping: atlas.mapping,
      parameters: { depthCompare: 'always' as const },
    }),
  ];
}

export interface AreaLayerInput {
  /** Resolves a design token name to numeric RGBA (conventions §5 rule 8). */
  color: (token: string) => Rgba;
  /** Height of the terrain at a position, as in `DeckLayerInput`. */
  elevation: (lon: number, lat: number) => number;
}

/** What a layer made of icons also needs. */
export interface IconLayerInput extends AreaLayerInput {
  atlas: IconAtlas;
}

const SEARCH_AREA_LINE_PX = 3;
const REFERENCE_POINT_SIZE_PX = 26;
const RAW_TRACK_LINE_PX = 3;
const RAW_TRACK_POINT_SIZE_PX = 12;

/**
 * The outline of the search area, at terrain height: each vertex is lifted to the terrain under it,
 * so the line follows the relief instead of sinking into it in a tilted view.
 */
export function buildSearchAreaLayers(
  descriptor: SearchAreaLayerDescriptor,
  { color, elevation }: AreaLayerInput,
): Layer[] {
  return [
    new PathLayer<{ path: [number, number, number][] }>({
      id: 'search-area-outline',
      data: descriptor.rings.map((ring) => ({
        path: ring.map(([lon, lat]): [number, number, number] => [lon, lat, elevation(lon, lat)]),
      })),
      getPath: (item) => item.path,
      getColor: color(descriptor.colorToken),
      getWidth: SEARCH_AREA_LINE_PX,
      widthUnits: 'pixels',
      jointRounded: true,
      capRounded: true,
    }),
  ];
}

const TRAIL_HALO_PX = 10;
const TRAIL_CORE_PX = 2.5;

export interface TrailColors {
  halo: Rgba;
  core: Rgba;
}

/** The two colors of the glowing trail, read from the tokens once (conventions §5 rule 8). */
export function trailColors(color: AreaLayerInput['color']): TrailColors {
  return { halo: color('--glow-accent-halo'), core: color('--glow-accent') };
}

/** The trail on the terrain: `[lon, lat, height]` per point, computed once per path and terrain. */
export function liftTrail(
  path: readonly (readonly [number, number])[],
  elevation: AreaLayerInput['elevation'],
): [number, number, number][] {
  return path.map(([lon, lat]): [number, number, number] => [lon, lat, elevation(lon, lat)]);
}

/**
 * The glowing trail of the selected participant (design §4.4): a wide soft halo under a thin bright
 * core. `opacity` fades it out. Depth is ignored, so buildings never hide it (NFR-904).
 */
export function buildSelectedTrailLayers(
  lifted: readonly [number, number, number][],
  colors: TrailColors,
  opacity = 1,
): Layer[] {
  const faded = (rgba: Rgba): Rgba => [rgba[0], rgba[1], rgba[2], Math.round(rgba[3] * opacity)];
  const common = {
    data: [{ path: lifted }],
    getPath: (item: { path: [number, number, number][] }) => item.path,
    widthUnits: 'pixels' as const,
    jointRounded: true,
    capRounded: true,
    parameters: { depthCompare: 'always' as const },
  };
  return [
    new PathLayer<{ path: [number, number, number][] }>({
      ...common,
      id: 'selected-trail-halo',
      getColor: faded(colors.halo),
      getWidth: TRAIL_HALO_PX,
    }),
    new PathLayer<{ path: [number, number, number][] }>({
      ...common,
      id: 'selected-trail-core',
      getColor: faded(colors.core),
      getWidth: TRAIL_CORE_PX,
    }),
  ];
}

export type TailLayerInput = AreaLayerInput;

const TAIL_WIDTH_PX = 2;

/**
 * The movement tails (design §4.5): one thin line per piece, on the terrain, its alpha fading toward the
 * oldest part. Depth is ignored, so buildings never hide a tail (NFR-904).
 */
export function buildTailLayers(
  descriptor: TailsLayerDescriptor,
  { color, elevation }: TailLayerInput,
): Layer[] {
  const [red, green, blue, alpha] = color('--map-tail');
  const data = descriptor.segments.map((segment) => ({
    from: [segment.from[0], segment.from[1], elevation(segment.from[0], segment.from[1])] as [
      number,
      number,
      number,
    ],
    to: [segment.to[0], segment.to[1], elevation(segment.to[0], segment.to[1])] as [
      number,
      number,
      number,
    ],
    color: [red, green, blue, Math.round(alpha * segment.alpha)] as Rgba,
  }));
  return [
    new LineLayer<(typeof data)[number]>({
      id: 'movement-tails',
      data,
      getSourcePosition: (d) => d.from,
      getTargetPosition: (d) => d.to,
      getColor: (d) => d.color,
      getWidth: TAIL_WIDTH_PX,
      widthUnits: 'pixels',
      parameters: { depthCompare: 'always' as const },
    }),
  ];
}

export interface ReferencePointLayerInput extends IconLayerInput {
  /** Resolves a reference point type code into a localised short label (FR-206 AC 1, ADR-0017). */
  typeLabel?: (typeCode: string) => string;
}

const REFERENCE_POINT_LABEL_SIZE_PX = 12;

export function buildReferencePointLayers(
  descriptor: ReferencePointsLayerDescriptor,
  { color, atlas, elevation, typeLabel }: ReferencePointLayerInput,
): Layer[] {
  // Positions are worked out now, into new data: deck.gl evaluates accessors only when the data
  // changes, so a height read lazily would stay the one of the first frame (before the terrain loaded).
  const data = descriptor.points.map((point) => ({
    point,
    label: point.type ? (typeLabel?.(point.type) ?? point.type) : '',
    position: [
      point.position[0],
      point.position[1],
      elevation(point.position[0], point.position[1]),
    ] as [number, number, number],
  }));
  const labelled = data.filter((item) => item.label.length > 0);
  const layers: Layer[] = [
    new IconLayer<(typeof data)[number]>({
      id: 'reference-points-markers',
      data,
      getPosition: (item) => item.position,
      getIcon: (item) => item.point.shape,
      getColor: (item) => color(item.point.colorToken),
      getSize: REFERENCE_POINT_SIZE_PX,
      sizeUnits: 'pixels',
      iconAtlas: atlas.url,
      iconMapping: atlas.mapping,
    }),
  ];
  if (labelled.length > 0) {
    layers.push(
      new TextLayer<(typeof data)[number]>({
        id: 'reference-points-labels',
        data: labelled,
        getPosition: (item) => item.position,
        getText: (item) => item.label,
        getColor: color('--map-label'),
        outlineColor: color('--map-label-halo'),
        outlineWidth: 2,
        fontSettings: { sdf: true },
        getSize: REFERENCE_POINT_LABEL_SIZE_PX,
        sizeUnits: 'pixels',
        getPixelOffset: [0, -18],
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'bottom',
      }),
    );
  }
  return layers;
}

const COVERAGE_ALPHA = 96;
const COVERAGE_LOW_ACCURACY_ALPHA = 120;
const GAPS_ALPHA = 56;

/** Bits of the stencil buffer: each coverage family marks the pixels it has drawn, so a pixel is drawn once per family. */
const STENCIL_NORMAL = 0b10;
const STENCIL_LOW_ACCURACY = 0b01;

/**
 * Parameters that make overlapping polygons look like one area: a polygon is drawn only where its stencil bit is not set yet, and sets it.
 * `stencilReadMask` selects the bits the test looks at (the WebGL path of luma.gl uses reference 0), `invert` with the write mask sets the bit.
 * Low-accuracy coverage tests the bits of both families, so it shows only where there is no normal coverage: an area covered with good
 * accuracy is counted and drawn as normal coverage (U_all minus U_normal, ADR-0018 rule 11). The deck is created with a stencil buffer
 * (`DeckLayers`). Depth is ignored: the polygons follow the terrain per vertex, and the order of the layers is the drawing order.
 */
const stencilOnce = (readMask: number, writeMask: number) => ({
  stencilCompare: 'equal' as const,
  stencilReadMask: readMask,
  stencilWriteMask: writeMask,
  stencilPassOperation: 'invert' as const,
  stencilFailOperation: 'keep' as const,
  stencilDepthFailOperation: 'keep' as const,
  depthCompare: 'always' as const,
});

interface DrawnPolygon {
  id: string;
  polygon: [number, number, number][][];
}

/** The rings of a polygon lifted onto the terrain, per vertex (the same height rule as the outline of the search area). */
const lifted = (
  rings: PolygonRings,
  elevation: AreaLayerInput['elevation'],
): [number, number, number][][] =>
  rings.map((ring) =>
    ring.map(([lon, lat]): [number, number, number] => [lon, lat, elevation(lon, lat)]),
  );

const drawnOf = (
  polygons: readonly CoveragePolygon[],
  elevation: AreaLayerInput['elevation'],
): DrawnPolygon[] => polygons.map((p) => ({ id: p.id, polygon: lifted(p.rings, elevation) }));

export interface CoverageGroupLayers {
  normal: Layer[];
  lowAccuracy: Layer[];
}

/** The layers of one participation's coverage: normal and low-accuracy are separate layers so that the renderer can order the families. */
export function buildCoverageGroupLayers(
  descriptor: CoverageLayerDescriptor,
  group: CoverageGroup,
  { color, elevation }: AreaLayerInput,
): CoverageGroupLayers {
  const layer = (
    suffix: string,
    polygons: readonly CoveragePolygon[],
    token: string,
    alpha: number,
    readMask: number,
    writeMask: number,
  ) =>
    new SolidPolygonLayer<DrawnPolygon>({
      id: `coverage-${suffix}-${group.id}`,
      data: drawnOf(polygons, elevation),
      getPolygon: (d) => d.polygon,
      getFillColor: withAlpha(color(token), alpha),
      parameters: stencilOnce(readMask, writeMask),
    });
  return {
    normal:
      group.normal.length === 0
        ? []
        : [
            layer(
              'normal',
              group.normal,
              descriptor.normalColorToken,
              COVERAGE_ALPHA,
              STENCIL_NORMAL,
              STENCIL_NORMAL,
            ),
          ],
    lowAccuracy:
      group.lowAccuracy.length === 0
        ? []
        : [
            layer(
              'low-accuracy',
              group.lowAccuracy,
              descriptor.lowAccuracyColorToken,
              COVERAGE_LOW_ACCURACY_ALPHA,
              STENCIL_NORMAL | STENCIL_LOW_ACCURACY,
              STENCIL_LOW_ACCURACY,
            ),
          ],
  };
}

/** The uncovered part of the search area as a light veil (FR-614). The polygons of one gaps geometry do not overlap. */
export function buildCoverageGapsLayers(
  descriptor: CoverageGapsLayerDescriptor,
  { color, elevation }: AreaLayerInput,
): Layer[] {
  if (descriptor.polygons.length === 0) return [];
  return [
    new SolidPolygonLayer<{ polygon: [number, number, number][][] }>({
      id: 'coverage-gaps-fill',
      data: descriptor.polygons.map((rings) => ({ polygon: lifted(rings, elevation) })),
      getPolygon: (d) => d.polygon,
      getFillColor: withAlpha(color(descriptor.colorToken), GAPS_ALPHA),
      parameters: { depthCompare: 'always' as const },
    }),
  ];
}

interface RawTrackSegmentDatum {
  path: [number, number, number][];
  colorToken: string;
  dashStyle: RawTrackDashStyle;
}

interface RawTrackPointDatum {
  point: RawTrackPointDescriptor;
  position: [number, number, number];
}

/** Subdivides a segment into dashed sub-paths so non-coverage segments are distinct without color alone (NFR-904). */
function segmentPathsFor(
  segment: RawTrackSegmentDescriptor,
  elevation: (lon: number, lat: number) => number,
): [number, number, number][][] {
  const [lon0, lat0] = segment.from;
  const [lon1, lat1] = segment.to;
  const at = (t: number): [number, number, number] => {
    const lon = lon0 + (lon1 - lon0) * t;
    const lat = lat0 + (lat1 - lat0) * t;
    return [lon, lat, elevation(lon, lat)];
  };

  if (segment.dashStyle === 'solid') {
    return [[at(0), at(1)]];
  }

  const intervals: readonly [number, number][] =
    segment.dashStyle === 'long-dash'
      ? [
          [0, 0.24],
          [0.38, 0.62],
          [0.76, 1],
        ]
      : segment.dashStyle === 'short-dash'
        ? [
            [0, 0.12],
            [0.22, 0.34],
            [0.44, 0.56],
            [0.66, 0.78],
            [0.88, 1],
          ]
        : [
            [0, 0.18],
            [0.32, 0.38],
            [0.52, 0.7],
            [0.84, 0.9],
          ];

  return intervals.map(([start, end]) => [at(start), at(end)]);
}

/**
 * deck.gl layers for one participant's raw track, with stable per-participation layer ids so
 * refreshing one searcher does not rebuild every other searcher's layers (NFR-106).
 */
export function buildParticipantRawTrackLayers(
  track: ParticipantRawTrackDescriptor,
  { color, atlas, elevation }: IconLayerInput,
): Layer[] {
  const segmentData: RawTrackSegmentDatum[] = track.segments.flatMap((segment) =>
    segmentPathsFor(segment, elevation).map((path) => ({
      path,
      colorToken: segment.colorToken,
      dashStyle: segment.dashStyle,
    })),
  );
  const pointData: RawTrackPointDatum[] = track.points.map((point) => ({
    point,
    position: [
      point.position[0],
      point.position[1],
      elevation(point.position[0], point.position[1]),
    ],
  }));

  return [
    new PathLayer<RawTrackSegmentDatum>({
      id: `raw-tracks-segments-${track.participationId}`,
      data: segmentData,
      getPath: (item) => item.path,
      getColor: (item) => color(item.colorToken),
      getWidth: RAW_TRACK_LINE_PX,
      widthUnits: 'pixels',
      capRounded: true,
    }),
    new IconLayer<RawTrackPointDatum>({
      id: `raw-tracks-points-${track.participationId}`,
      data: pointData,
      getPosition: (item) => item.position,
      getIcon: (item) => item.point.shape,
      getColor: (item) => color(item.point.colorToken),
      getSize: RAW_TRACK_POINT_SIZE_PX,
      sizeUnits: 'pixels',
      iconAtlas: atlas.url,
      iconMapping: atlas.mapping,
    }),
  ];
}

export function buildRawTrackLayers(
  descriptor: RawTracksLayerDescriptor,
  input: IconLayerInput,
): Layer[] {
  return descriptor.tracks.flatMap((track) => buildParticipantRawTrackLayers(track, input));
}

export interface PolygonDraftPreview {
  readonly vertices: readonly (readonly [lon: number, lat: number])[];
  readonly closed: boolean;
  readonly valid: boolean;
}

const DRAFT_FILL_ALPHA = 56;
const DRAFT_LINE_PX = 3;

/**
 * deck.gl preview layers for an in-progress polygon draft (S6-20).
 * Valid drafts render with `--color-accent`; invalid drafts (self-intersecting or zero-area)
 * render with `--color-danger-bg`.
 */
export function buildPolygonDraftLayers(
  draft: PolygonDraftPreview,
  {
    color,
    elevation,
  }: {
    color: (token: string) => Rgba;
    elevation: (lon: number, lat: number) => number;
  },
): Layer[] {
  if (draft.vertices.length < 2) return [];
  const token = draft.vertices.length >= 3 && !draft.valid ? '--color-danger-bg' : '--color-accent';
  const baseColor = color(token);
  const elevated = draft.vertices.map(([lon, lat]): [number, number, number] => [
    lon,
    lat,
    elevation(lon, lat),
  ]);
  const first = elevated[0];
  const outlinePath =
    (draft.closed || draft.vertices.length >= 3) && first ? [...elevated, first] : elevated;

  const layers: Layer[] = [];
  if (draft.vertices.length >= 3 && first) {
    layers.push(
      new SolidPolygonLayer<{ polygon: [number, number, number][] }>({
        id: 'polygon-draft-fill',
        data: [{ polygon: [...elevated, first] }],
        getPolygon: (item) => item.polygon,
        getFillColor: withAlpha(baseColor, DRAFT_FILL_ALPHA),
      }),
    );
  }
  layers.push(
    new PathLayer<{ path: [number, number, number][] }>({
      id: 'polygon-draft-outline',
      data: [{ path: outlinePath }],
      getPath: (item) => item.path,
      getColor: baseColor,
      getWidth: DRAFT_LINE_PX,
      widthUnits: 'pixels',
      capRounded: true,
      jointRounded: true,
    }),
  );
  return layers;
}

export interface TasksLayerInput extends AreaLayerInput {
  /** Formats a task's map label (name + optional coverage % estimate, FR-608, FR-610). */
  formatLabel: (task: TaskAreaDescriptor) => string;
}

const TASK_FILL_ALPHA = 42;
const TASK_OUTLINE_PX = 2.5;
const TASK_LABEL_SIZE_PX = 12;

/**
 * deck.gl layers for area tasks (S6-25, FR-401, FR-608): filled polygon tinted by task state,
 * state-colored outline, and a terrain-lifted label with name and per-task coverage % estimate.
 */
export function buildTasksLayers(
  descriptor: TasksLayerDescriptor,
  { color, elevation, formatLabel }: TasksLayerInput,
): Layer[] {
  if (descriptor.tasks.length === 0) return [];

  const polygons = descriptor.tasks.map((task) => ({
    task,
    polygon: task.rings.map((ring) =>
      ring.map(([lon, lat]): [number, number, number] => [lon, lat, elevation(lon, lat)]),
    ),
  }));

  const outlines = descriptor.tasks.flatMap((task) =>
    task.rings.map((ring) => ({
      colorToken: task.colorToken,
      path: ring.map(([lon, lat]): [number, number, number] => [lon, lat, elevation(lon, lat)]),
    })),
  );

  const labels = descriptor.tasks.map((task) => ({
    text: formatLabel(task),
    position: [
      task.labelPosition[0],
      task.labelPosition[1],
      elevation(task.labelPosition[0], task.labelPosition[1]),
    ] as [number, number, number],
  }));

  return [
    new SolidPolygonLayer<(typeof polygons)[number]>({
      id: 'tasks-fill',
      data: polygons,
      getPolygon: (item) => item.polygon,
      getFillColor: (item) => withAlpha(color(item.task.colorToken), TASK_FILL_ALPHA),
    }),
    new PathLayer<(typeof outlines)[number]>({
      id: 'tasks-outline',
      data: outlines,
      getPath: (item) => item.path,
      getColor: (item) => color(item.colorToken),
      getWidth: TASK_OUTLINE_PX,
      widthUnits: 'pixels',
      jointRounded: true,
      capRounded: true,
    }),
    new TextLayer<(typeof labels)[number]>({
      id: 'tasks-labels',
      data: labels,
      getPosition: (item) => item.position,
      getText: (item) => item.text,
      getColor: color('--map-label'),
      outlineColor: color('--map-label-halo'),
      outlineWidth: 2,
      fontSettings: { sdf: true },
      getSize: TASK_LABEL_SIZE_PX,
      sizeUnits: 'pixels',
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
    }),
  ];
}
