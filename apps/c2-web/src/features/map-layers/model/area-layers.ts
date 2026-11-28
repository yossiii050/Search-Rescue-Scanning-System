import type { IncidentSummary, ReferencePoint } from '@sar/contracts';
import type {
  MarkerShape,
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
  const isCircle =
    incident.searchAreaShape.type === 'circle' && incident.searchAreaShape.radiusM !== undefined;
  return {
    kind: 'search-area',
    id: 'search-area',
    rings: ringsOf(incident.searchArea),
    colorToken: '--map-search-area',
    ...(isCircle
      ? {
          center: [incident.primaryReferencePoint.lon, incident.primaryReferencePoint.lat] as const,
          radiusM: incident.searchAreaShape.radiusM,
        }
      : {}),
  };
}

function shapeForReferencePointType(type: string, isPrimary: boolean): MarkerShape {
  if (isPrimary) return 'diamond';
  switch (type) {
    case 'ipp':
      return 'diamond';
    case 'pls':
      return 'triangle';
    case 'lkp':
      return 'square';
    case 'family-report':
      return 'ring';
    case 'verified-finding':
      return 'cross';
    default:
      return 'dot';
  }
}

export function referencePointsLayerOf(
  incident: IncidentSummary,
  referencePoints?: Readonly<Record<string, ReferencePoint>>,
  referencePointIds?: readonly string[],
): ReferencePointsLayerDescriptor {
  const ids = referencePointIds ?? (referencePoints ? Object.keys(referencePoints) : []);
  if (referencePoints && ids.length > 0) {
    return {
      kind: 'reference-points',
      id: 'reference-points',
      points: ids.flatMap((id) => {
        const rp = referencePoints[id];
        if (!rp) return [];
        return [
          {
            id: rp.referencePointId,
            position: [rp.location.lon, rp.location.lat] as const,
            shape: shapeForReferencePointType(rp.type, rp.isPrimary),
            colorToken: rp.isPrimary ? '--map-reference-point' : '--map-search-area',
            type: rp.type,
            isPrimary: rp.isPrimary,
          },
        ];
      }),
    };
  }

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
        type: 'ipp',
        isPrimary: true,
      },
    ],
  };
}
