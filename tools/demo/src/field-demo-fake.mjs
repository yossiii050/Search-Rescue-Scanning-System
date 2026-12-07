// An in-memory stand-in for the parts of the stack that field-demo-lib.mjs calls (Keycloak admin, identity ICD-005, operations ICD-004),
// with the same status codes and reason codes. Used by `--dry-run` (which prints the calls) and by the unit tests. It is not a contract
// mock: it only models what the demo preparation needs.

const ROLE_CAPABLE = ['exercise-controller', 'incident-commander'];

export function createFakeBackend({ admin, roleDelayCalls = 0, idPrefix = 'fake' } = {}) {
  const accounts = new Map(); // username -> { id, username, password, attributes, requiredActions }
  const profiles = new Map(); // id -> identity User
  const incidents = new Map(); // id -> IncidentSummary + activeParticipantCount
  const loggedIn = new Set();
  const calls = [];
  const pendingRoles = new Map(); // username -> calls left before operations sees the role
  let sequence = 0;
  const nextId = (kind) => `${idPrefix}-${kind}-${(sequence += 1)}`;

  const addAccount = (username, password, attributes = {}) => {
    const account = { id: nextId('user'), username, password, attributes, requiredActions: [] };
    accounts.set(username, account);
    return account;
  };
  if (admin) addAccount(admin.username, admin.password).isAdmin = true;

  const accountById = (id) => [...accounts.values()].find((a) => a.id === id);
  const trustOf = (codes) =>
    codes.includes('tl-qualified')
      ? 'tl-qualified'
      : codes.includes('trained')
        ? 'trained'
        : 'casual';
  const problem = (status, reasonCode) => ({ status, data: { status, reasonCode } });
  const ok = (data, status = 200) => ({ status, data });

  function provision(account) {
    if (!profiles.has(account.id)) {
      profiles.set(account.id, {
        userId: account.id,
        displayName: account.attributes.displayName?.[0] ?? account.username,
        phone: account.attributes.phone?.[0] ?? '+972500000000',
        status: 'active',
        globalRoles: account.isAdmin ? ['system-administrator'] : [],
        qualifications: [],
        trustLevel: 'casual',
        version: 1,
      });
    }
    return profiles.get(account.id);
  }

  function canRunIncidents(username) {
    const account = accounts.get(username);
    const profile = account && profiles.get(account.id);
    if (!profile?.globalRoles.some((r) => ROLE_CAPABLE.includes(r))) return false;
    const left = pendingRoles.get(username) ?? 0;
    if (left > 0) {
      pendingRoles.set(username, left - 1);
      return false;
    }
    return true;
  }

  function keycloak({ method, path, body }) {
    const [route, query] = path.split('?');
    if (method === 'GET' && route === '/users') {
      const username = new URLSearchParams(query).get('username');
      const account = accounts.get(username);
      return ok(
        account ? [{ id: account.id, username, requiredActions: account.requiredActions }] : [],
      );
    }
    if (method === 'POST' && route === '/users') {
      if (accounts.has(body.username)) return problem(409);
      const account = addAccount(body.username, body.credentials?.[0]?.value, body.attributes);
      return { status: 201, data: undefined, location: `http://keycloak.fake/users/${account.id}` };
    }
    const match = /^\/users\/([^/]+)(\/reset-password)?$/.exec(route);
    const account = match && accountById(match[1]);
    if (!account) return problem(404);
    if (method === 'GET' && !match[2])
      return ok({
        id: account.id,
        username: account.username,
        requiredActions: account.requiredActions,
      });
    if (method === 'PUT' && !match[2]) {
      account.requiredActions = body.requiredActions ?? [];
      return { status: 204 };
    }
    if (method === 'PUT' && match[2]) {
      account.password = body.value;
      return { status: 204 };
    }
    return problem(405);
  }

  function edge({ method, path, body, as }) {
    if (!loggedIn.has(as)) return problem(401, 'auth.token-missing');
    const caller = accounts.get(as);
    if (method === 'GET' && path === '/v1/me')
      return ok({ user: provision(caller), capabilities: [], capabilitiesVersion: 1 });

    const user = /^\/v1\/users\/([^/]+)(?:\/(roles|qualifications))?$/.exec(path);
    if (user) {
      if (!caller.isAdmin) return problem(403, 'auth.capability-missing');
      const profile = profiles.get(user[1]);
      if (!profile) return problem(404, 'user.not-found');
      if (method === 'GET' && !user[2]) return ok(profile);
      if (method === 'PUT') {
        if (body.expectedVersion !== profile.version)
          return problem(409, 'concurrency.version-conflict');
        if (user[2] === 'roles') {
          const added = body.roles.filter((r) => !profile.globalRoles.includes(r));
          profile.globalRoles = [...body.roles];
          if (added.length > 0)
            pendingRoles.set(accountById(profile.userId).username, roleDelayCalls);
        } else {
          profile.qualifications = body.codes.map((code) => ({ code, sensitive: false }));
          profile.trustLevel = trustOf(body.codes);
        }
        profile.version += 1;
        return ok(profile);
      }
    }

    if (method === 'POST' && path === '/v1/incidents') {
      if (!canRunIncidents(as)) return problem(403, 'auth.capability-missing');
      const incident = {
        incidentId: nextId('incident'),
        name: body.name,
        mode: body.mode,
        state: 'open',
        primaryReferencePoint: body.primaryReferencePoint,
        searchAreaShape: { type: 'circle', radiusM: 500 },
        version: 1,
        activeParticipantCount: 0,
      };
      incidents.set(incident.incidentId, incident);
      return ok(incident, 201);
    }
    const one = /^\/v1\/incidents\/([^/]+)(?:\/(search-area|close))?$/.exec(path);
    if (one) {
      if (!canRunIncidents(as)) return problem(403, 'auth.capability-missing');
      const incident = incidents.get(one[1]);
      if (!incident) return problem(404, 'incident.not-found');
      if (method === 'GET' && !one[2]) {
        const { activeParticipantCount, ...summary } = incident;
        return ok({ incident: summary, openedAt: '2026-12-07T00:00:00Z', activeParticipantCount });
      }
      if (incident.state !== 'open') return problem(422, 'incident.not-open');
      if (body.expectedVersion !== incident.version)
        return problem(409, 'concurrency.version-conflict');
      if (one[2] === 'search-area') incident.searchAreaShape = body.shape;
      if (one[2] === 'close') {
        if (incident.activeParticipantCount > 0 && !body.override) {
          return problem(409, 'incident.accountability-not-empty');
        }
        incident.state = 'closed';
        incident.outcome = body.outcome;
        incident.activeParticipantCount = 0;
      }
      incident.version += 1;
      const { activeParticipantCount, ...summary } = incident;
      return ok(summary);
    }
    return problem(404);
  }

  async function http(request) {
    calls.push(request);
    if (request.target === 'login') {
      const account = accounts.get(request.username);
      const valid =
        account && account.password === request.password && account.requiredActions.length === 0;
      if (valid) loggedIn.add(request.username);
      return { status: valid ? 200 : 401 };
    }
    if (request.target === 'keycloak') return keycloak(request);
    return edge(request);
  }

  /** Recreates what a saved state describes (for `--reset --dry-run`): the two accounts with their grants and the open incident. */
  function seed(state) {
    for (const [key, role] of [
      ['controller', 'exercise-controller'],
      ['field', undefined],
    ]) {
      const saved = state[key];
      if (!saved) continue;
      const account = {
        id: saved.userId,
        username: saved.username,
        password: state.password,
        attributes: {},
        requiredActions: [],
      };
      accounts.set(saved.username, account);
      const profile = provision(account);
      // The controller holds the role while the incident is open, whether or not this command granted it.
      if (role) profile.globalRoles = [role];
      if (!role && saved.grantedTrained) {
        profile.qualifications = [{ code: 'trained', sensitive: false }];
        profile.trustLevel = 'trained';
      }
    }
    if (state.incident) {
      incidents.set(state.incident.incidentId, {
        incidentId: state.incident.incidentId,
        name: state.incident.name,
        mode: 'exercise',
        state: 'open',
        primaryReferencePoint: { lat: state.incident.lat, lon: state.incident.lon },
        searchAreaShape: { type: 'circle', radiusM: state.incident.radiusM },
        version: 1,
        activeParticipantCount: 1,
      });
    }
  }

  return { http, seed, calls, accounts, profiles, incidents };
}
