// Thin client of the public APIs through the edge gateway (S2-20). Plain fetch: no generated client is needed for a script.
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import './runtime-env.mjs';

export const edgeUrl = (
  process.env.SAR_EDGE_URL ??
  process.env.EDGE_PUBLIC_ORIGIN ??
  'http://localhost:5000'
).replace(/\/$/, '');
export const c2Url = (
  process.env.SAR_C2_URL ??
  process.env.C2_PUBLIC_ORIGIN ??
  'http://localhost:5173'
).replace(/\/$/, '');
// Development principal for C2 read-only views (c2.view) when SAR_C2_TOKEN is not provided; simulator and exercise mutations
// authenticate with Keycloak OAuth2 client credentials (`simulator` client, S4-12).
export const principal = process.env.SAR_DEV_PRINCIPAL ?? 'controller';
export const simulatorClientId = process.env.SAR_SIMULATOR_CLIENT_ID ?? 'simulator';
export const simulatorClientSecret =
  process.env.SAR_SIMULATOR_CLIENT_SECRET ??
  process.env.SIMULATOR_CLIENT_SECRET ??
  'simulator_dev_secret';
export const simulatorTokenUrl =
  process.env.SAR_SIMULATOR_TOKEN_URL ?? `${edgeUrl}/auth/realms/sar/protocol/openid-connect/token`;

export class ApiError extends Error {
  constructor(status, reasonCode, url) {
    super(`${status} ${reasonCode ?? ''} ${url}`.trim());
    this.status = status;
    this.reasonCode = reasonCode;
  }
}

/**
 * OAuth2 client-credentials token provider with proactive refresh before expiry (S4-12 AC 1).
 * Never logs or includes the client secret or access token in error messages (NFR-602).
 */
export function createClientCredentialsProvider({
  tokenUrl = simulatorTokenUrl,
  clientId = simulatorClientId,
  clientSecret = simulatorClientSecret,
  refreshAheadSec = 30,
  now = () => Date.now(),
  fetchImpl = fetch,
} = {}) {
  let cachedToken = null;
  let refreshAtMs = 0;
  let inflight = null;

  async function fetchFreshToken() {
    if (!clientSecret) {
      throw new Error('SIMULATOR_CLIENT_SECRET is required for client-credentials authentication.');
    }
    const response = await fetchImpl(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
    });
    if (!response.ok) {
      throw new Error(
        `Token endpoint rejected client_credentials for '${clientId}' with HTTP ${response.status}.`,
      );
    }
    const payload = await response.json();
    if (!payload?.access_token) {
      throw new Error('Token endpoint response did not contain an access_token.');
    }
    const expiresInSec =
      typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 300;
    const effectiveRefreshAhead = Math.min(
      refreshAheadSec,
      Math.max(1, Math.floor(expiresInSec / 5)),
    );
    cachedToken = payload.access_token;
    refreshAtMs = now() + Math.max(1, expiresInSec - effectiveRefreshAhead) * 1000;
    return cachedToken;
  }

  return {
    async getToken() {
      if (cachedToken && now() < refreshAtMs) return cachedToken;
      if (!inflight) {
        inflight = fetchFreshToken().finally(() => {
          inflight = null;
        });
      }
      return inflight;
    },
    invalidate(failedToken) {
      if (cachedToken === failedToken) {
        cachedToken = null;
        refreshAtMs = 0;
      }
    },
  };
}

const simulatorTokens = createClientCredentialsProvider();

async function sendJson(method, path, body, authHeaders) {
  const response = await fetch(`${edgeUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...authHeaders,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const data = text === '' ? undefined : JSON.parse(text);
  return { response, data };
}

/** Authenticated call using the `simulator` client-credentials bearer token, retrying once on 401 (S4-12). */
export async function simulatorApi(method, path, body) {
  let token = await simulatorTokens.getToken();
  let { response, data } = await sendJson(method, path, body, {
    Authorization: `Bearer ${token}`,
  });
  if (response.status === 401) {
    simulatorTokens.invalidate(token);
    token = await simulatorTokens.getToken();
    ({ response, data } = await sendJson(method, path, body, {
      Authorization: `Bearer ${token}`,
    }));
  }
  if (!response.ok) throw new ApiError(response.status, data?.reasonCode, path);
  return data;
}

/** C2 read-only call (`c2.view`): uses SAR_C2_TOKEN when set, otherwise the development principal. */
export async function api(method, path, body) {
  const c2Token = process.env.SAR_C2_TOKEN;
  const authHeaders = c2Token
    ? { Authorization: `Bearer ${c2Token}` }
    : { 'X-Dev-Principal': principal };
  const { response, data } = await sendJson(method, path, body, authHeaders);
  if (!response.ok) throw new ApiError(response.status, data?.reasonCode, path);
  return data;
}

export const openIncident = (name, lat, lon, coverageSettings) =>
  simulatorApi('POST', '/v1/incidents', {
    name,
    mode: 'exercise',
    primaryReferencePoint: { lat, lon },
    ...(coverageSettings === undefined ? {} : { coverageSettings }),
  });

export const startRun = (request) => simulatorApi('POST', '/v1/simulator/runs', request);
export const getRun = (runId) => simulatorApi('GET', `/v1/simulator/runs/${runId}`);
export const pauseSearcher = (runId, participationId) =>
  simulatorApi('POST', `/v1/simulator/runs/${runId}/searchers/${participationId}/pause`);
export const resumeSearcher = (runId, participationId) =>
  simulatorApi('POST', `/v1/simulator/runs/${runId}/searchers/${participationId}/resume`);
export const stopRun = (runId) => simulatorApi('POST', `/v1/simulator/runs/${runId}/stop`);
export const telemetrySnapshot = (incidentId) =>
  api('GET', `/v1/c2/incidents/${incidentId}/telemetry-snapshot`);
export const operationsSnapshot = (incidentId) =>
  api('GET', `/v1/c2/incidents/${incidentId}/operations-snapshot`);
export const coverageSnapshot = (incidentId) =>
  api('GET', `/v1/c2/incidents/${incidentId}/coverage-snapshot`);
/** Raw tracks (FR-611); `participationIds` and `fromTime` are optional filters. */
export const tracks = (incidentId, participationIds = [], fromTime) => {
  const query = [
    ...participationIds.map((id) => `participationId=${id}`),
    ...(fromTime === undefined ? [] : [`fromTime=${encodeURIComponent(fromTime)}`]),
  ].join('&');
  return api('GET', `/v1/c2/incidents/${incidentId}/tracks${query === '' ? '' : `?${query}`}`);
};
/** Changes the coverage settings of an incident (FR-612); the incident version comes from the operations snapshot. */
export const changeCoverageSettings = async (incidentId, settings) => {
  const { incident } = await operationsSnapshot(incidentId);
  return simulatorApi('PUT', `/v1/incidents/${incidentId}/coverage-settings`, {
    settings,
    expectedVersion: incident.version,
  });
};

// Scenario injection of the simulator (S3-10, D9): repeatable bad data for the filters of the coverage.
const searcherPath = (runId, participationId, action) =>
  `/v1/simulator/runs/${runId}/searchers/${participationId}/${action}`;
export const speedBurst = (runId, participationId, speedKmh, durationSec) =>
  simulatorApi('POST', searcherPath(runId, participationId, 'speed-burst'), {
    speedKmh,
    durationSec,
  });
export const jump = (runId, participationId, distanceM) =>
  simulatorApi('POST', searcherPath(runId, participationId, 'jump'), { distanceM });
export const degradeAccuracy = (runId, participationId, accuracyM, durationSec) =>
  simulatorApi('POST', searcherPath(runId, participationId, 'degrade-accuracy'), {
    accuracyM,
    durationSec,
  });

/**
 * Connects to the C2 hub and calls `onMessage` for every live message: as the development principal, or with `accessToken`;
 * `transport` pins a SignalR transport (the C2 web app uses WebSockets).
 */
export async function connectHub(incidentId, onMessage, { accessToken, transport } = {}) {
  const connection = new HubConnectionBuilder()
    .withUrl(`${edgeUrl}/hubs/c2`, {
      accessTokenFactory: () => accessToken ?? `dev:${principal}`,
      ...(transport === undefined ? {} : { transport }),
    })
    .configureLogging(LogLevel.Warning)
    .build();
  connection.on('onMessage', onMessage);
  await connection.start();
  try {
    const subscribed = await connection.invoke('subscribeIncident', incidentId);
    return { connection, subscribed };
  } catch (error) {
    // The caller never gets a refused connection, so it is closed here; an open one keeps the process alive.
    await connection.stop().catch(() => undefined);
    throw error;
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitFor(what, condition, timeoutMs, stepMs = 250) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await condition();
    if (value) return value;
    if (Date.now() > deadline)
      throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(stepMs);
  }
}
