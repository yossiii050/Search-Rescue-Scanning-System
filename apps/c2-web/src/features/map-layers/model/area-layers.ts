import type { IncidentSummary } from '@sar/contracts';
import type {
  ReferencePointsLayerDescriptor,
  SearchAreaLayerDescriptor,
} from './layer-descriptors';

type Ring = readonly (readonly [number, number])[];

const ringOf = (positions: readonly (readonly number[])[]): Ring =>
  positions.flatMap((p) =>
    p[0] !== undefined && p[1] !== undefined ? [[p[0], p[1]] as const] : [],
  );

/** Outline rings of the search area geometry; other geometry types have no area to outline. */
function ringsOf(geometry: IncidentSummary['searchArea']): readonly Ring[] {
  switch (geometry.type) {
    case 'Polygon':
      return geometry.coordinates.map(ringOf);
    case 'MultiPolygon':
      return geometry.coordinates.flatMap((polygon) => polygon.map(ringOf));
    default:
      return [];
  }
}

export function searchAreaLayerOf(incident: IncidentSummary): SearchAreaLayerDescriptor {
  return {
    kind: 'search-area',
    id: 'search-area',
    rings: ringsOf(incident.searchArea),
    colorToken: '--map-search-area',
  };
}

export function referencePointsLayerOf(incident: IncidentSummary): ReferencePointsLayerDescriptor {
  const { lat, lon } = incident.primaryReferencePoint;
  return {
    kind: 'reference-points',
    id: 'reference-points',
    points: [
      {
        id: 'primary',
        position: [lon, lat],
        shape: 'diamond',
        colorToken: '--map-reference-point',
      },
    ],
  };
}
