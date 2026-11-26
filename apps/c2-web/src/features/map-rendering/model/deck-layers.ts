import { IconLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { Layer } from '@deck.gl/core';
import type {
  ParticipantMarker,
  ParticipantRawTrackDescriptor,
  ParticipantsLayerDescriptor,
  RawTrackDashStyle,
  RawTrackPointDescriptor,
  RawTrackSegmentDescriptor,
  RawTracksLayerDescriptor,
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
