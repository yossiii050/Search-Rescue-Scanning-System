#!/usr/bin/env node
// Prepare the live Sprint 8 field demo without creating duplicate incidents, users,
// search areas, or tasks on a repeated run. S9-08: checks the clocks first (OQ-158) and makes the Keycloak clients
// accept the public origins (OQ-154), so a clean machine needs no kcadm script. Undo: field-demo-reset.mjs.
import { randomUUID } from 'node:crypto';
import { admin, apiAs, keycloakUrl } from './auth.mjs';
import { checkClocks } from './clock-check.mjs';
import { ensureClients } from './keycloak-clients.mjs';
import {
  ensureIncidentCommander,
  ensureTrainedUser,
  getSeededAdminToken,
} from './field-demo-auth.mjs';
import {
  FIELD_DEMO_C2_ACCOUNT,
  FIELD_DEMO_C2_DISPLAY_NAME,
  FIELD_DEMO_C2_USERNAME,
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

// 1. Clocks (OQ-157, OQ-158): a PC or Docker clock behind real time makes telemetry reject every phone report.
await checkClocks({ edgeUrl });

// 2. Keycloak clients (OQ-154): the public origins of deploy/compose/.env, also on an older keycloak-db volume.
const clients = await ensureClients(admin, {
  fieldOrigin: process.env.FIELD_PUBLIC_ORIGIN,
  c2Origin: process.env.C2_PUBLIC_ORIGIN ?? c2Url,
  edgeOrigin: process.env.EDGE_PUBLIC_ORIGIN ?? edgeUrl,
});
console.log('Keycloak clients: ' + clients.join(', '));

// 3. Accounts (OQ-153), incident, search area, and task (OQ-151).
const passwordInfo = await getFieldDemoPassword();

const adminToken = await getSeededAdminToken();
const commanderToken = await ensureIncidentCommander(adminToken);
const adminCall = (method, path, body) => apiAs(commanderToken, method, path, body);

// The C2 sign-in for the person running the demo (OQ-172): an Incident Commander with a stored password, because the
// script's own commander gets a new random password on every run and a seeded administrator has no incident capabilities.
const c2Username = process.env.SAR_FIELD_DEMO_C2_USERNAME ?? FIELD_DEMO_C2_USERNAME;
const c2PasswordInfo = await getFieldDemoPassword({ account: FIELD_DEMO_C2_ACCOUNT });
await ensureIncidentCommander(adminToken, {
  username: c2Username,
  displayName: FIELD_DEMO_C2_DISPLAY_NAME,
  password: c2PasswordInfo.password,
});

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
    '  Phone user: ' + username + ' (Trained)',
    '  Password:  ' + passwordInfo.source + ' (value is not printed)',
    '  C2 user:   ' + c2Username + ' (Incident Commander), password: ' + c2PasswordInfo.source,
    '  Edge:      ' + edgeUrl,
    '  Keycloak:  ' + keycloakUrl,
    '  Join:      the Exercise incident is accepting field joins',
    '  Task:      ' + FIELD_DEMO_TASK_NAME + ' is available in the task queue',
    '  Field app: Keycloak client field-web allows ' +
      (process.env.FIELD_PUBLIC_ORIGIN ?? 'http://localhost:5174'),
    '  Undo:      npm run field-demo-reset',
    '',
  ].join('\n'),
);
