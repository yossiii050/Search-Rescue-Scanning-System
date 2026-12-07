import { BrowserGeolocationProvider } from './location/browser-geolocation-provider';
import { createLoopbackCore } from './loopback-core';
import { browserGeolocation, createBrowserDevice } from './platform/browser-device';
import { systemClock } from './platform/clock';
import { createMemoryDevice } from './platform/device';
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

const LOCATION_SOURCES = ['replay', 'gnss'] as const;
type LocationSource = (typeof LOCATION_SOURCES)[number];

/**
 * The location source named by `VITE_FIELD_LOCATION`: unset or empty means `replay` (the fixture track, desk demos
 * and e2e); `gnss` is the phone's GNSS through the browser (field use, the iPhone check). Anything else throws.
 */
export function selectLocationSource(value: string | undefined): LocationSource {
  const name = value?.trim() || 'replay';
  if ((LOCATION_SOURCES as readonly string[]).includes(name)) return name as LocationSource;
  throw new Error(
    `VITE_FIELD_LOCATION=${name} is not available: use ${LOCATION_SOURCES.join(', ')}`,
  );
}

/**
 * The app's core, on the gateway that `VITE_FIELD_GATEWAY` selects (milestone M1: the loopback and the fixture), with
 * the browser's device adapters (readiness) and the location source that `VITE_FIELD_LOCATION` selects.
 */
function createDefaultCore(): FieldCore {
  selectGateway(import.meta.env['VITE_FIELD_GATEWAY'] as string | undefined);
  const source = selectLocationSource(import.meta.env['VITE_FIELD_LOCATION'] as string | undefined);
  const visibility = browserVisibilitySignal();
  // jsdom (the app's component tests) has none of these browser APIs: the in-memory device stands in.
  const browserDevice = import.meta.env.MODE === 'test' ? null : createBrowserDevice();
  const device = browserDevice ?? createMemoryDevice();
  return createLoopbackCore({
    online: browserOnlineSignal(),
    visibility,
    device,
    ...(source === 'gnss'
      ? {
          location: new BrowserGeolocationProvider({
            geolocation: browserGeolocation(),
            clock: systemClock,
            visibility,
            ...(browserDevice ? { wakeLock: browserDevice.wakeLock } : {}),
          }),
        }
      : {}),
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
  });
}

export const core: FieldCore = createDefaultCore();
