import { createLoopbackCore } from './loopback-core';
import { browserOnlineSignal, browserVisibilitySignal } from './platform/signals';
import type { FieldCore } from './types';

/** The gateways the app can run on. `http` (`HttpFieldGateway`) arrives with S8-12. */
const AVAILABLE_GATEWAYS = ['loopback'] as const;
type GatewayKind = (typeof AVAILABLE_GATEWAYS)[number];

/**
 * The gateway named by `VITE_FIELD_GATEWAY`: unset or empty means `loopback`. Any other value (a typo, or `http`
 * before S8-12) throws, so a build never runs on another gateway than the one asked for.
 */
export function selectGateway(value: string | undefined): GatewayKind {
  const name = value?.trim() || 'loopback';
  if ((AVAILABLE_GATEWAYS as readonly string[]).includes(name)) return name as GatewayKind;
  throw new Error(
    `VITE_FIELD_GATEWAY=${name} is not available: use ${AVAILABLE_GATEWAYS.join(', ')} (http arrives with S8-12)`,
  );
}

/** The app's core, on the gateway that `VITE_FIELD_GATEWAY` selects (milestone M1: the loopback and the fixture). */
function createDefaultCore(): FieldCore {
  selectGateway(import.meta.env['VITE_FIELD_GATEWAY'] as string | undefined);
  return createLoopbackCore({
    online: browserOnlineSignal(),
    visibility: browserVisibilitySignal(),
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
  });
}

export const core: FieldCore = createDefaultCore();
