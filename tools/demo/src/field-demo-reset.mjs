#!/usr/bin/env node
// Undo of field-demo-setup.mjs (S9-08): resolves any open SOS and closes every open Exercise incident named
// "Sprint 8 live field demo" (end of search, then close; checked-in participants are checked out by the close with
// an override, FR-213, FR-214). The accounts `field-demo`, `field-demo-c2` and `field-demo-commander` and the Keycloak client origins
// stay: the next setup reuses them (OQ-134 interim, OQ-153). Idempotent: with nothing open it changes nothing.
import { apiAs } from './auth.mjs';
import { getSeededAdminToken, ensureIncidentCommander } from './field-demo-auth.mjs';
import {
  FIELD_DEMO_INCIDENT_NAME,
  closeExerciseIncident,
  findOpenIncident,
  openSosAlerts,
} from './field-demo-lib.mjs';

const adminToken = await getSeededAdminToken();
const commanderToken = await ensureIncidentCommander(adminToken);
const call = (method, path, body) => apiAs(commanderToken, method, path, body);

const isDemoIncident = (item) => item.name === FIELD_DEMO_INCIDENT_NAME && item.mode === 'exercise';

const lines = [];
const seen = new Set();
for (;;) {
  const incident = await findOpenIncident(
    call,
    (item) => isDemoIncident(item) && !seen.has(item.incidentId),
  );
  if (!incident) break;
  seen.add(incident.incidentId);

  const snapshot = await call(
    'GET',
    '/v1/c2/incidents/' + incident.incidentId + '/operations-snapshot',
  );
  if (snapshot.status !== 200) {
    throw new Error('Reading the demo operations snapshot answered ' + snapshot.status + '.');
  }
  for (const alert of openSosAlerts(snapshot.data)) {
    const resolved = await call('POST', '/v1/alerts/' + alert.alertId + '/resolve-sos', {
      note: 'Field demo reset',
      expectedVersion: alert.version,
    });
    if (resolved.status !== 200) {
      throw new Error('Resolving SOS ' + alert.alertId + ' answered ' + resolved.status + '.');
    }
  }
  const how = await closeExerciseIncident(call, incident.incidentId, 'Field demo reset');
  lines.push('  ' + incident.name + ' (' + incident.incidentId + '): ' + how);
}

console.log(
  [
    '',
    lines.length === 0
      ? 'Nothing to reset: no open "' + FIELD_DEMO_INCIDENT_NAME + '" incident.'
      : 'Field demo reset:',
    ...lines,
    '  Kept: the accounts field-demo, field-demo-c2 and field-demo-commander, the Keycloak client origins.',
    '  Next: npm run field-demo-setup opens a new demo incident.',
    '',
  ].join('\n'),
);
