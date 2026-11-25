import { useEffect } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import { cameraFor, type CameraFocus } from '../model/camera-focus';

const FLY_MS = 800;

/**
 * Moves the camera when a new focus request arrives (FR-711). Renders nothing. A user who prefers
 * reduced motion gets the move without the animation.
 */
export function CameraFocusController({ focus }: { focus: CameraFocus | undefined }) {
  const map = useMap().current?.getMap();
  const requestId = focus?.requestId;
  useEffect(() => {
    if (!map || !focus) return;
    const container = map.getContainer();
    const { center, zoom, bearing, pitch } = cameraFor(
      focus,
      { width: container.clientWidth, height: container.clientHeight },
      { zoom: map.getZoom() },
    );
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.easeTo({
      center,
      zoom,
      ...(bearing === undefined ? {} : { bearing }),
      ...(pitch === undefined ? {} : { pitch }),
      duration: reduced ? 0 : FLY_MS,
    });
    // Only a new request moves the camera, not a re-render with the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, requestId]);
  return null;
}
