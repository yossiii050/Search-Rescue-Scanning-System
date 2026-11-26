// Thin client of the public APIs through the edge gateway (S2-20). Plain fetch: no generated client is needed for a script.
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';

export const edgeUrl = (process.env.SAR_EDGE_URL ?? 'http://localhost:5000').replace(/\/$/, '');
export const c2Url = (process.env.SAR_C2_URL ?? 'http://localhost:5173').replace(/\/$/, '');
// Development principal (D5): the header of the development authentication handler. The Exercise Controller bundle may open
// Exercise incidents, view the C2, and manage simulations.
export const principal = process.env.SAR_DEV_PRINCIPAL ?? 'controller';

export class ApiError extends Error {
  constructor(status, reasonCode, url) {
    super(`${status} ${reasonCode ?? ''} ${url}`.trim());
    this.status = status;
    this.reasonCode = reasonCode;
  }
}

export async function api(method, path, body) {
  const response = await fetch(`${edgeUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Dev-Principal': principal,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const data = text === '' ? undefined : JSON.parse(text);
  if (!response.ok) throw new ApiError(response.status, data?.reasonCode, path);
  return data;
}

export const openIncident = (name, lat, lon, coverageSettings) =>
  api('POST', '/v1/incidents', {
    name,
    mode: 'exercise',
    primaryReferencePoint: { lat, lon },
    ...(coverageSettings === undefined ? {} : { coverageSettings }),
  });

export const startRun = (request) => api('POST', '/v1/simulator/runs', request);
export const getRun = (runId) => api('GET', `/v1/simulator/runs/${runId}`);
export const pauseSearcher = (runId, participationId) =>
  api('POST', `/v1/simulator/runs/${runId}/searchers/${participationId}/pause`);
export const resumeSearcher = (runId, participationId) =>
  api('POST', `/v1/simulator/runs/${runId}/searchers/${participationId}/resume`);
export const stopRun = (runId) => api('POST', `/v1/simulator/runs/${runId}/stop`);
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
  return api('PUT', `/v1/incidents/${incidentId}/coverage-settings`, {
    settings,
    expectedVersion: incident.version,
  });
};

// Scenario injection of the simulator (S3-10, D9): repeatable bad data for the filters of the coverage.
const searcherPath = (runId, participationId, action) =>
  `/v1/simulator/runs/${runId}/searchers/${participationId}/${action}`;
export const speedBurst = (runId, participationId, speedKmh, durationSec) =>
  api('POST', searcherPath(runId, participationId, 'speed-burst'), { speedKmh, durationSec });
export const jump = (runId, participationId, distanceM) =>
  api('POST', searcherPath(runId, participationId, 'jump'), { distanceM });
export const degradeAccuracy = (runId, participationId, accuracyM, durationSec) =>
  api('POST', searcherPath(runId, participationId, 'degrade-accuracy'), { accuracyM, durationSec });

/** Connects to the C2 hub as the principal and calls `onMessage` for every live message. */
export async function connectHub(incidentId, onMessage) {
  const connection = new HubConnectionBuilder()
    .withUrl(`${edgeUrl}/hubs/c2`, { accessTokenFactory: () => `dev:${principal}` })
    .configureLogging(LogLevel.Warning)
    .build();
  connection.on('onMessage', onMessage);
  await connection.start();
  const subscribed = await connection.invoke('subscribeIncident', incidentId);
  return { connection, subscribed };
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
