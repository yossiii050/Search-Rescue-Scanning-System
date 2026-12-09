import { type CreateCoreOptions, createCore } from './create-core';
import {
  FieldHubClient,
  type FieldHubConnectionFactory,
  signalRFieldHub,
} from './gateway/field-hub';
import { HttpFieldGateway } from './gateway/http-field-gateway';
import type { FetchLike } from '@sar/api-client';
import { systemClock } from './platform/clock';
import type { FieldCore } from './types';

export interface HttpCoreOptions extends Omit<CreateCoreOptions, 'gateway' | 'downlinkPush'> {
  /** Base URL of the edge gateway (`VITE_FIELD_API_BASE_URL`); empty for the page's own origin. */
  baseUrl: string;
  /**
   * The user's access token for the API and the field hub: `default-core.ts` passes the Keycloak session's
   * (`OidcSessionProvider.getAccessToken`, S8-06); without a token the server answers `401`.
   */
  getAccessToken: () => Promise<string | null>;
  /** Tests pass the mocked server; default `globalThis.fetch`. */
  fetch?: FetchLike;
  /** Tests pass a fake hub; default a SignalR connection to `${baseUrl}/hubs/field`. */
  hubConnection?: FieldHubConnectionFactory;
  requestTimeoutMs?: number;
}

/**
 * A core on the real backend (S8-12): `HttpFieldGateway` on the generated clients, and the field hub so a downlink
 * message arrives at once instead of at the next pull (ICD-001 §4.4). No developer controls (`core.dev` is null).
 */
export function createHttpCore(options: HttpCoreOptions): FieldCore {
  const { baseUrl, getAccessToken, fetch, hubConnection, requestTimeoutMs, ...coreOptions } =
    options;
  const gateway = new HttpFieldGateway({
    baseUrl,
    getAccessToken,
    ...(fetch ? { fetch } : {}),
    ...(requestTimeoutMs === undefined ? {} : { requestTimeoutMs }),
    ...(coreOptions.clockSkew ? { clockSkew: coreOptions.clockSkew } : {}),
  });
  const hub = new FieldHubClient({
    connect: hubConnection ?? signalRFieldHub(`${baseUrl.replace(/\/+$/, '')}/hubs/field`),
    getAccessToken,
    clock: coreOptions.clock ?? systemClock,
    ...(coreOptions.random ? { random: coreOptions.random } : {}),
    ...(coreOptions.clockSkew ? { clockSkew: coreOptions.clockSkew } : {}),
  });
  const core = createCore({ ...coreOptions, gateway, downlinkPush: hub });
  return {
    ...core,
    dispose() {
      core.dispose();
      hub.dispose();
    },
  };
}
