export type {
  CoverageGapsLayerDescriptor,
  CoverageGroup,
  CoverageLayerDescriptor,
  CoveragePolygon,
  LayerDescriptor,
  LayerId,
  MarkerShape,
  ParticipantMarker,
  ParticipantRawTrackDescriptor,
  ParticipantsLayerDescriptor,
  PolygonRings,
  RawTrackDashStyle,
  RawTrackPointDescriptor,
  RawTrackSegmentDescriptor,
  RawTracksLayerDescriptor,
  ReferencePointsLayerDescriptor,
  SearchAreaLayerDescriptor,
  TaskAreaDescriptor,
  TailsLayerDescriptor,
  TasksLayerDescriptor,
} from './model/layer-descriptors';
export {
  QUALIFICATION_ROLES,
  ROLE_COLOR_TOKEN,
  roleBadges,
  type RoleCode,
} from './model/role-badges';
export type { LegendSymbol } from './model/legend';
export { useLayerLegend, useMapLayers } from './use-map-layers';
