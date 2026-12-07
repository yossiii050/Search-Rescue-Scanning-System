import { useCore } from '../../core/react';
import { DEV_PANEL_MARKER, DevControlsView } from './dev-controls-view';

/**
 * Developer panel (dev builds only, route `/__dev`): fires the fixture events of the loopback server, simulates
 * network loss, a hidden page, and a faster clock, and shows every store. English only: it is a tool, not a screen.
 */
export function DevPanel() {
  const core = useCore();
  if (!core.dev)
    return <main id={DEV_PANEL_MARKER}>The developer panel needs the loopback gateway.</main>;
  return <DevControlsView core={core} dev={core.dev} />;
}
