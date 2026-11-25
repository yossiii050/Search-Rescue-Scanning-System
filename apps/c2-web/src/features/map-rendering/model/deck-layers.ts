import { IconLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { Layer } from '@deck.gl/core';
import type { ParticipantMarker, ParticipantsLayerDescriptor } from '../../map-layers';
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
    new IconLayer<Drawn>({
      id: 'participants-markers',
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
