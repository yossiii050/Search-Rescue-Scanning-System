import { createLoopbackCore } from './loopback-core';
import { browserOnlineSignal, browserVisibilitySignal } from './platform/signals';
import type { FieldCore } from './types';

/**
 * The app's core, chosen by `VITE_FIELD_GATEWAY`: `loopback` (default, milestone M1) uses the field fixture and the
 * fixture track. `http` arrives with S8-12 (`HttpFieldGateway`); until then it falls back to the loopback.
 */
function createDefaultCore(): FieldCore {
  const gateway = (import.meta.env['VITE_FIELD_GATEWAY'] as string | undefined) ?? 'loopback';
  if (gateway !== 'loopback')
    console.warn(`VITE_FIELD_GATEWAY=${gateway} is not available yet (S8-12); using loopback`);
  return createLoopbackCore({
    online: browserOnlineSignal(),
    visibility: browserVisibilitySignal(),
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
  });
}

export const core: FieldCore = createDefaultCore();
