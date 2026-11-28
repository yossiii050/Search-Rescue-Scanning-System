import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Marker } from 'react-map-gl/maplibre';
import { codeLabel } from '../../../shared/lib/code-label';
import type {
  LayerDescriptor,
  ReferencePointsLayerDescriptor,
  SearchAreaLayerDescriptor,
} from '../../map-layers';
import { distanceMeters, radiusHandlePosition } from '../model/geo-drag';
import styles from './map-canvas.module.css';

export interface MapEditHandlesProps {
  layers: readonly LayerDescriptor[];
  canMoveReferencePoints: boolean;
  canEditSearchArea: boolean;
  onReferencePointMove?:
    | ((referencePointId: string, location: { lat: number; lon: number }) => void)
    | undefined;
  onSearchAreaRadiusChange?: ((radiusM: number) => void) | undefined;
}

/**
 * Draggable map handles for moving reference points and resizing a circular search area.
 * Dragging updates local preview only; the parent command callback fires once on release (S5-15 AC 2).
 */
export function MapEditHandles({
  layers,
  canMoveReferencePoints,
  canEditSearchArea,
  onReferencePointMove,
  onSearchAreaRadiusChange,
}: MapEditHandlesProps) {
  const { t } = useTranslation();
  const [dragPositions, setDragPositions] = useState<
    Readonly<Record<string, readonly [lon: number, lat: number]>>
  >({});
  const [dragRadiusM, setDragRadiusM] = useState<number | undefined>(undefined);

  const refLayer = layers.find(
    (layer): layer is ReferencePointsLayerDescriptor => layer.kind === 'reference-points',
  );
  const areaLayer = layers.find(
    (layer): layer is SearchAreaLayerDescriptor => layer.kind === 'search-area',
  );

  const refPoints = canMoveReferencePoints && onReferencePointMove ? (refLayer?.points ?? []) : [];
  const center = areaLayer?.center;
  const radiusM = areaLayer?.radiusM;
  const showRadiusHandle =
    canEditSearchArea &&
    Boolean(onSearchAreaRadiusChange) &&
    center !== undefined &&
    radiusM !== undefined;

  const activeRadiusM = dragRadiusM ?? radiusM;
  const radiusHandle =
    showRadiusHandle && center && activeRadiusM !== undefined
      ? radiusHandlePosition(center, activeRadiusM)
      : undefined;

  const refPointHandles = refPoints.map((point) => {
    const [lon, lat] = dragPositions[point.id] ?? point.position;
    const pointTypeText = point.type ? codeLabel(t, 'type', point.type) : point.id;
    const handleLabel = t('map-rendering:edit.moveReferencePoint', { type: pointTypeText });
    return { point, lon, lat, handleLabel };
  });

  return (
    <>
      {refPointHandles.map(({ point, lon, lat, handleLabel }) => (
        <Marker
          key={`ref-handle-${point.id}`}
          longitude={lon}
          latitude={lat}
          draggable
          onDrag={(event) => {
            const next: readonly [number, number] = [event.lngLat.lng, event.lngLat.lat];
            setDragPositions((prev) => ({ ...prev, [point.id]: next }));
          }}
          onDragEnd={(event) => {
            const { lat: nextLat, lng: nextLon } = event.lngLat;
            setDragPositions((prev) => {
              const next = { ...prev };
              delete next[point.id];
              return next;
            });
            onReferencePointMove?.(point.id, { lat: nextLat, lon: nextLon });
          }}
        >
          <span
            className={styles.dragHandle}
            data-edit-handle={`reference-point:${point.id}`}
            aria-label={handleLabel}
            title={handleLabel}
          />
        </Marker>
      ))}
      {radiusHandle && center ? (
        <Marker
          key="search-area-radius-handle"
          longitude={radiusHandle[0]}
          latitude={radiusHandle[1]}
          draggable
          onDrag={(event) => {
            const nextRadius = Math.max(
              1,
              Math.round(distanceMeters(center, [event.lngLat.lng, event.lngLat.lat])),
            );
            setDragRadiusM(nextRadius);
          }}
          onDragEnd={(event) => {
            const nextRadius = Math.max(
              1,
              Math.round(distanceMeters(center, [event.lngLat.lng, event.lngLat.lat])),
            );
            setDragRadiusM(undefined);
            onSearchAreaRadiusChange?.(nextRadius);
          }}
        >
          <span
            className={styles.radiusHandle}
            data-edit-handle="search-area-radius"
            aria-label={t('map-rendering:edit.resizeSearchArea')}
            title={t('map-rendering:edit.resizeSearchArea')}
          />
        </Marker>
      ) : null}
    </>
  );
}
