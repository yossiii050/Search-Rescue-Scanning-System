import { IconLayer, PathLayer, ScatterplotLayer, SolidPolygonLayer } from '@deck.gl/layers';
import type { Layer } from '@deck.gl/core';
import type {
  CoverageGapsLayerDescriptor,
  CoverageGroup,
  CoverageLayerDescriptor,
  CoveragePolygon,
  ParticipantMarker,
  PolygonRings,
  ParticipantsLayerDescriptor,
  ReferencePointsLayerDescriptor,
  SearchAreaLayerDescriptor,
} from '../../map-layers';
import type { Rgba } from '../../../shared/styles/token-color';
import type { IconAtlas } from './icon-atlas';

export interface DeckLayerInput {
  descriptor: ParticipantsLayerDescriptor;
  /** Where each marker is drawn now (the animated position), by id. */
  positions: ReadonlyMap<string, readonly [number, number]>;
  /** Resolves a design token name to numeric RGBA (conventions §5 rule 8). */
  color: (token: string) => Rgba;
  atlas: IconAtlas;
  /** Height of the terrain at a position, in metres as drawn (exaggeration included); 0 where it is not known yet. */
  elevation: (lon: number, lat: number) => number;
}

interface Drawn {
  marker: ParticipantMarker;
  position: [number, number, number];
}

const MARKER_SIZE_PX = 22;
const SIMULATED_RING_RADIUS_PX = 14;
const SELECTED_RING_RADIUS_PX = 20;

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
}: DeckLayerInput): Layer[] {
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
      getLineColor: color('--map-participant-simulated'),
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
    new IconLayer<Drawn>({
      id: 'participants-markers',
      pickable: true,
      data: drawn,
      getPosition,
      getIcon: (d) => d.marker.shape,
      getColor: (d) => color(d.marker.colorToken),
      getSize: MARKER_SIZE_PX,
      sizeUnits: 'pixels',
      iconAtlas: atlas.url,
      iconMapping: atlas.mapping,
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

export function buildReferencePointLayers(
  descriptor: ReferencePointsLayerDescriptor,
  { color, atlas, elevation }: IconLayerInput,
): Layer[] {
  // Positions are worked out now, into new data: deck.gl evaluates accessors only when the data
  // changes, so a height read lazily would stay the one of the first frame (before the terrain loaded).
  const data = descriptor.points.map((point) => ({
    point,
    position: [
      point.position[0],
      point.position[1],
      elevation(point.position[0], point.position[1]),
    ] as [number, number, number],
  }));
  return [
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
