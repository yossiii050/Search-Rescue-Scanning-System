import { createHttpCore } from './http-core';
import { createLoopbackCore } from './loopback-core';
import { browserOnlineSignal, browserVisibilitySignal } from './platform/signals';
import type { FieldCore } from './types';

/** The gateways the app can run on: the loopback server model, or the backend through `HttpFieldGateway`. */
const AVAILABLE_GATEWAYS = ['loopback', 'http'] as const;
type GatewayKind = (typeof AVAILABLE_GATEWAYS)[number];

/**
 * The gateway named by `VITE_FIELD_GATEWAY`: unset or empty means `loopback`. Any other value (a typo) throws, so a
 * build never runs on another gateway than the one asked for.
 */
export function selectGateway(value: string | undefined): GatewayKind {
  const name = value?.trim() || 'loopback';
  if ((AVAILABLE_GATEWAYS as readonly string[]).includes(name)) return name as GatewayKind;
  throw new Error(
    `VITE_FIELD_GATEWAY=${name} is not available: use ${AVAILABLE_GATEWAYS.join(', ')}`,
  );
}

/**
 * The app's core, on the gateway that `VITE_FIELD_GATEWAY` selects. `http` talks to the edge gateway at
 * `VITE_FIELD_API_BASE_URL` (default: the page's own origin, OQ-147). Until S8-06 wires the Keycloak session it has
 * no user and no access token (`signIn()` answers `command.not-allowed`), and until S8-03 no location source (OQ-148).
 */
function createDefaultCore(): FieldCore {
  const common = {
    online: browserOnlineSignal(),
    visibility: browserVisibilitySignal(),
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
  };
  if (selectGateway(import.meta.env['VITE_FIELD_GATEWAY'] as string | undefined) === 'http')
    return createHttpCore({
      ...common,
      baseUrl: (import.meta.env['VITE_FIELD_API_BASE_URL'] as string | undefined) ?? '',
      getAccessToken: () => Promise.resolve(null),
    });
  return createLoopbackCore(common);
}

export const core: FieldCore = createDefaultCore();
