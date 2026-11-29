import { useEffect, useRef } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import { cameraFor, NO_PADDING, type CameraFocus, type ChromePadding } from '../model/camera-focus';

export interface CameraFocusControllerProps {
  focus: CameraFocus | undefined;
  /** Reads the chrome that covers the map at the moment the camera moves (after layout). */
  getPadding?: (() => ChromePadding) | undefined;
  /** Top-down mode: the camera looks straight down (pitch 0) instead of keeping its tilt. */
  topDown?: boolean | undefined;
  /** Length of a fly-to in milliseconds (`--duration-camera`). */
  durationMs?: number | undefined;
}

const FLY_MS = 1200;

/**
 * Moves the camera when a new focus request arrives (FR-711): flies there keeping the tilt and the
 * bearing, with the target centered in the visible map area. A user who prefers reduced motion gets
 * the move without the animation (duration 0); the engine stops a flight when the user moves the
 * map. Renders nothing.
 */
export function CameraFocusController({
  focus,
  getPadding,
  topDown = false,
  durationMs = FLY_MS,
}: CameraFocusControllerProps) {
  const map = useMap().current?.getMap();
  const requestId = focus?.requestId;
  // The latest values at the moment of the request, without moving the camera when they change.
  const latest = useRef({ getPadding, topDown, durationMs });
  useEffect(() => {
    latest.current = { getPadding, topDown, durationMs };
  });
  useEffect(() => {
    if (!map || !focus) return;
    // One frame later, so a panel opened by the same action is laid out and counted in the padding.
    const frame = requestAnimationFrame(() => {
      const { getPadding: read, topDown: flat, durationMs: duration } = latest.current;
      const container = map.getContainer();
      const target = cameraFor(
        focus,
        { width: container.clientWidth, height: container.clientHeight },
        { zoom: map.getZoom(), pitch: map.getPitch() },
        read?.() ?? NO_PADDING,
        flat,
      );
      const reduced = globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
      // The padding stays on the map until the next focus: the view center follows the visible area.
      map.easeTo({
        center: target.center,
        zoom: target.zoom,
        padding: target.padding,
        ...(target.pitch === undefined ? {} : { pitch: target.pitch }),
        duration: reduced ? 0 : duration,
      });
    });
    return () => cancelAnimationFrame(frame);
    // Only a new request moves the camera, not a re-render with the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, requestId]);
  return null;
}
