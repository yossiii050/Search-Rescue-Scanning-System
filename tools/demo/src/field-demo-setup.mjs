#!/usr/bin/env node
// Prepare the live Sprint 8 field demo without creating duplicate incidents, users,
// search areas, or tasks on a repeated run.
import { randomUUID } from 'node:crypto';
import { apiAs, keycloakUrl } from './auth.mjs';
import {
  ensureIncidentCommander,
  ensureTrainedUser,
  getSeededAdminToken,
} from './field-demo-auth.mjs';
import {
  FIELD_DEMO_DISPLAY_NAME,
  FIELD_DEMO_INCIDENT_NAME,
  FIELD_DEMO_POINT,
  FIELD_DEMO_TASK_NAME,
  FIELD_DEMO_USERNAME,
  findOpenIncident,
  getFieldDemoPassword,
} from './field-demo-lib.mjs';
import { c2Url, edgeUrl, waitFor } from './client.mjs';

const username = process.env.SAR_FIELD_DEMO_USERNAME ?? FIELD_DEMO_USERNAME;
const passwordInfo = await getFieldDemoPassword();

const adminToken = await getSeededAdminToken();
const commanderToken = await ensureIncidentCommander(adminToken);
const adminCall = (method, path, body) => apiAs(commanderToken, method, path, body);

const { accessToken: fieldToken } = await ensureTrainedUser({
  adminToken,
  username,
  displayName: FIELD_DEMO_DISPLAY_NAME,
  password: passwordInfo.password,
});

let incident = await findOpenIncident(
  adminCall,
  (item) =>
    item.name === FIELD_DEMO_INCIDENT_NAME &&
    item.mode === 'exercise' &&
    item.subStatus !== 'demobilizing',
);
if (!incident) {
  const created = await adminCall('POST', '/v1/incidents', {
    name: FIELD_DEMO_INCIDENT_NAME,
    mode: 'exercise',
    primaryReferencePoint: FIELD_DEMO_POINT,
  });
  if (created.status !== 201) {
    throw new Error('Creating the Exercise demo incident answered ' + created.status + '.');
  }
  incident = created.data;
}
const incidentId = incident.incidentId;
const readIncident = async () => {
  const result = await adminCall('GET', '/v1/incidents/' + incidentId);
  if (result.status !== 200)
    throw new Error('Reading demo incident answered ' + result.status + '.');
  return result.data.incident;
};

let currentIncident = await readIncident();
if (
  currentIncident.searchAreaShape?.type !== 'circle' ||
  currentIncident.searchAreaShape.radiusM !== 800
) {
  const updated = await adminCall('PUT', '/v1/incidents/' + incidentId + '/search-area', {
    shape: { type: 'circle', radiusM: 800 },
    expectedVersion: currentIncident.version,
  });
  if (updated.status !== 200) {
    throw new Error('Setting the demo search area answered ' + updated.status + '.');
  }
  currentIncident = updated.data;
}

const snapshot = await adminCall('GET', '/v1/c2/incidents/' + incidentId + '/operations-snapshot');
if (snapshot.status !== 200) {
  throw new Error('Reading the demo operations snapshot answered ' + snapshot.status + '.');
}
const activeDemoTask = (snapshot.data.tasks ?? []).find(
  (task) =>
    task.name === FIELD_DEMO_TASK_NAME &&
    !['closed', 'cancelled', 'suspended'].includes(task.state),
);
if (!activeDemoTask) {
  const { lat, lon } = FIELD_DEMO_POINT;
  const task = await adminCall('POST', '/v1/incidents/' + incidentId + '/tasks', {
    name: FIELD_DEMO_TASK_NAME,
    type: 'area-scan',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon - 0.002, lat - 0.001],
          [lon + 0.002, lat - 0.001],
          [lon + 0.002, lat + 0.001],
          [lon - 0.002, lat + 0.001],
          [lon - 0.002, lat - 0.001],
        ],
      ],
    },
    sweepWidthM: 20,
    instructions: 'Sprint 8 field demo search area',
    requestId: randomUUID(),
  });
  if (task.status !== 201) throw new Error('Creating the demo task answered ' + task.status + '.');
}

const fieldIncident = await waitFor(
  'the Exercise incident in the field incident list',
  async () => {
    const result = await apiAs(fieldToken, 'GET', '/v1/field/incidents');
    return result.status === 200
      ? result.data.items.find((item) => item.incidentId === incidentId && item.acceptingJoins)
      : undefined;
  },
  20_000,
);

console.log(
  [
    '',
    'Ready for the Sprint 8 live field demo.',
    '',
    '  Incident:  ' + fieldIncident.name + ' (' + incidentId + ')',
    '  C2:        ' + c2Url + '/incidents/' + incidentId,
    '  Username:  ' + username,
    '  Password:  ' + passwordInfo.source + ' (value is not printed)',
    '  Edge:      ' + edgeUrl,
    '  Keycloak:  ' + keycloakUrl,
    '  Join:      the Exercise incident is accepting field joins',
    '  Task:      ' + FIELD_DEMO_TASK_NAME + ' is available in the task queue',
    '',
  ].join('\n'),
);
