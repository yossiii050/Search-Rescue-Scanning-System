import { useTranslation } from 'react-i18next';
import { Marker } from 'react-map-gl/maplibre';
import type { LonLat } from '../../../shared/lib/polygon-geometry';
import styles from './polygon-draw-toolbar.module.css';

export interface PolygonDrawHandlesProps {
  vertices: readonly LonLat[];
  closed: boolean;
  onMoveVertex: (index: number, vertex: LonLat) => void;
  onClose: () => void;
}

/**
 * Draggable vertex markers for the active polygon draft. Clicking the first vertex once at least
 * 3 vertices exist closes the polygon ring.
 */
export function PolygonDrawHandles({
  vertices,
  closed,
  onMoveVertex,
  onClose,
}: PolygonDrawHandlesProps) {
  const { t } = useTranslation();
  const canCloseAtFirst = !closed && vertices.length >= 3;

  return (
    <>
      {vertices.map(([lon, lat], index) => {
        const isFirstCloseTarget = index === 0 && canCloseAtFirst;
        const label = isFirstCloseTarget
          ? t('map-rendering:draw.closeFirstVertex')
          : t('map-rendering:draw.vertexHandle', { index: index + 1 });

        return (
          <Marker
            key={`polygon-vertex-${index}`}
            longitude={lon}
            latitude={lat}
            draggable
            onDrag={(event) => {
              onMoveVertex(index, [event.lngLat.lng, event.lngLat.lat]);
            }}
            onDragEnd={(event) => {
              onMoveVertex(index, [event.lngLat.lng, event.lngLat.lat]);
            }}
          >
            <button
              type="button"
              className={
                isFirstCloseTarget
                  ? `${styles.vertexHandle} ${styles.vertexHandleClose}`
                  : styles.vertexHandle
              }
              aria-label={label}
              title={label}
              onClick={(event) => {
                event.stopPropagation();
                if (isFirstCloseTarget) onClose();
              }}
            />
          </Marker>
        );
      })}
    </>
  );
}
