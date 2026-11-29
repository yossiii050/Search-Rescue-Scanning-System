/** Simulated drone camera controls (S6U-16 follow-up). They move a 3D map only: no real data. */
export type DroneMode = 'overview' | 'street';

/** Overview: the teaser camera. Street level: a simulated low, close view (no real imagery). */
export const DRONE_MODES: Readonly<Record<DroneMode, { zoomOffset: number; pitch: number }>> = {
  overview: { zoomOffset: 0, pitch: 75 },
  street: { zoomOffset: 2, pitch: 80 },
};

export const DRONE_ZOOM_MIN = 10;
export const DRONE_ZOOM_MAX = 18;
const PAN_PX = 60;
const ROTATE_DEG = 15;
const TILT_DEG = 5;
const ZOOM_STEP = 0.5;

export type DroneAction =
  | { type: 'pan'; dx: number; dy: number }
  | { type: 'rotate'; degrees: number }
  | { type: 'tilt'; degrees: number }
  | { type: 'zoom'; delta: number }
  | { type: 'reset' };

/** Keys: arrows pan; Shift+left/right rotate; Shift+up/down tilt; + and - zoom; 0 resets. */
export function keyAction(key: string, shift: boolean): DroneAction | undefined {
  switch (key) {
    case 'ArrowLeft':
      return shift ? { type: 'rotate', degrees: -ROTATE_DEG } : { type: 'pan', dx: -PAN_PX, dy: 0 };
    case 'ArrowRight':
      return shift ? { type: 'rotate', degrees: ROTATE_DEG } : { type: 'pan', dx: PAN_PX, dy: 0 };
    case 'ArrowUp':
      return shift ? { type: 'tilt', degrees: TILT_DEG } : { type: 'pan', dx: 0, dy: -PAN_PX };
    case 'ArrowDown':
      return shift ? { type: 'tilt', degrees: -TILT_DEG } : { type: 'pan', dx: 0, dy: PAN_PX };
    case '+':
    case '=':
      return { type: 'zoom', delta: ZOOM_STEP };
    case '-':
      return { type: 'zoom', delta: -ZOOM_STEP };
    case '0':
      return { type: 'reset' };
    default:
      return undefined;
  }
}

/** The camera of a mode around a base zoom, with the zoom kept in range. */
export function modeCamera(mode: DroneMode, baseZoom: number) {
  const { zoomOffset, pitch } = DRONE_MODES[mode];
  return { zoom: clampZoom(baseZoom + zoomOffset), pitch };
}

export const clampZoom = (zoom: number) => Math.min(Math.max(zoom, DRONE_ZOOM_MIN), DRONE_ZOOM_MAX);
