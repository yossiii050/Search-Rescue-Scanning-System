// Preparation of the live field demo of Sprint 8 (docs/backlog/sprint-08.md section 5, steps 14 to 18; S8-13): an Exercise incident that
// accepts joins, a Trained field user for the phone, and an Exercise Controller for the C2. Only public APIs are used: the identity API
// (ICD-005) for roles and qualifications, the operations API (ICD-004) for the incident, and the Keycloak admin API for the accounts, as
// the earlier demos do (auth.mjs). The flow talks to one `http(request)` function, so the same code runs against the stack, against the
// in-memory fake of field-demo-fake.mjs (tests), or prints its calls (--dry-run).
import { randomInt } from 'node:crypto';

export const FIELD_DEMO_DEFAULTS = Object.freeze({
  name: 'Exercise – Ben Shemen forest',
  lat: 31.935,
  lon: 34.945,
  radiusM: 1000,
});

export const DEMO_ACCOUNTS = Object.freeze({
  controller: Object.freeze({
    username: 'field-demo-controller',
    displayName: 'Field Demo Controller',
    phone: '+972500000802',
    role: 'exercise-controller',
  }),
  field: Object.freeze({
    username: 'field-demo',
    displayName: 'Field Demo',
    phone: '+972500000801',
  }),
});

const TRUSTED_LEVELS = ['trained', 'tl-qualified'];
const STATE_FORMAT = 1;

export class FieldDemoError extends Error {}

export const usage = `Usage: node tools/demo/src/field-demo.mjs [options]
  Prepares the live field demo (sprint-08 section 5, steps 14 to 18) on the running stack:
  an Exercise incident that accepts joins, a Trained field user, and an Exercise Controller for the C2.
  A second run reuses what exists.

  --name "<name>"     Incident name (default "${FIELD_DEMO_DEFAULTS.name}")
  --lat <deg>         Center of the search area (default ${FIELD_DEMO_DEFAULTS.lat}); use where you will walk
  --lon <deg>         (default ${FIELD_DEMO_DEFAULTS.lon})
  --radius <m>        Search-area radius in meters (default ${FIELD_DEMO_DEFAULTS.radiusM})
  --reset             Close the incident this command opened and remove the role and the qualification it granted
  --dry-run           Print the HTTP calls of a run without calling the stack (no state is written)
  --help              This text`;

/** Parses the command line; throws FieldDemoError on a bad option. */
export function parseArgs(argv) {
  const options = { ...FIELD_DEMO_DEFAULTS, reset: false, dryRun: false, help: false };
  const numberOf = (flag, value, check) => {
    const n = Number(value);
    if (value === undefined || value.startsWith('--') || !Number.isFinite(n) || !check(n)) {
      throw new FieldDemoError(`${flag} needs a valid number`);
    }
    return n;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    switch (flag) {
      case '--reset':
        options.reset = true;
        break;
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      case '--name': {
        const value = argv[(i += 1)];
        if (!value || value.startsWith('--') || value.trim().length > 200) {
          throw new FieldDemoError('--name needs a name of 1 to 200 characters');
        }
        options.name = value.trim();
        break;
      }
      case '--lat':
        options.lat = numberOf(flag, argv[(i += 1)], (n) => n >= -90 && n <= 90);
        break;
      case '--lon':
        options.lon = numberOf(flag, argv[(i += 1)], (n) => n >= -180 && n <= 180);
        break;
      case '--radius':
        options.radiusM = numberOf(flag, argv[(i += 1)], (n) => n > 0);
        break;
      default:
        throw new FieldDemoError(`unknown option ${flag}`);
    }
  }
  return options;
}

/** A password that is easy to type on a phone (no l, 1, o, 0), for example `sar-k7m2-x9pq`. */
export function generatePassword(pick = randomInt) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const part = () => Array.from({ length: 4 }, () => alphabet[pick(alphabet.length)]).join('');
  return `sar-${part()}-${part()}`;
}

/** The request body as printed by --dry-run: passwords and credentials never appear. */
export function redact(body) {
  if (body === undefined) return undefined;
  return JSON.parse(
    JSON.stringify(body, (key, value) =>
      /^(password|value|credentials|secret)$/i.test(key) ? '***' : value,
    ),
  );
}

/** One line per request, as printed by --dry-run. */
export function describeRequest(request, urls) {
  if (request.target === 'login') {
    return `POST ${urls.edgeUrl}/auth/realms/sar/protocol/openid-connect/token  (password grant of ${request.username})`;
  }
  const url =
    request.target === 'keycloak'
      ? `${urls.keycloakUrl}/auth/admin/realms/sar${request.path}`
      : `${urls.edgeUrl}${request.path}`;
  const actor = request.target === 'keycloak' ? 'Keycloak admin' : request.as;
  const body = request.body === undefined ? '' : ` ${JSON.stringify(redact(request.body))}`;
  return `${request.method} ${url}  (as ${actor})${body}`;
}

const tokenHint = (status) =>
  status === 401
    ? ' (the token was rejected: check that SAR_EDGE_URL equals EDGE_PUBLIC_ORIGIN in deploy/compose/.env)'
    : '';

function need(response, status, what) {
  const allowed = Array.isArray(status) ? status : [status];
  if (!allowed.includes(response.status)) {
    const reason = response.data?.reasonCode ? ` ${response.data.reasonCode}` : '';
    throw new FieldDemoError(
      `${what}: answered ${response.status}${reason}${tokenHint(response.status)}`,
    );
  }
  return response.data;
}

/** Repeats a call while it answers 403: a new role reaches `operations` through the bus a moment after identity shows it. */
async function whileForbidden(ctx, call) {
  const deadline = ctx.now() + ctx.roleWaitMs;
  for (;;) {
    const response = await call();
    if (response.status !== 403 || ctx.now() >= deadline) return response;
    await ctx.sleep(500);
  }
}

async function keycloakUserId(ctx, username) {
  const found = need(
    await ctx.http({
      target: 'keycloak',
      method: 'GET',
      path: `/users?username=${encodeURIComponent(username)}&exact=true`,
    }),
    200,
    `finding ${username} in Keycloak`,
  );
  return found?.[0]?.id;
}

/** Logs in the seeded administrator; on a fresh stack its first login is completed the way auth.mjs does it (development only). */
async function loginAdmin(ctx) {
  const { username, password } = ctx.admin;
  if ((await ctx.http({ target: 'login', username, password })).status === 200) return;
  const id = await keycloakUserId(ctx, username);
  if (!id)
    throw new FieldDemoError(`the seeded administrator ${username} does not exist in Keycloak`);
  const current = need(
    await ctx.http({ target: 'keycloak', method: 'GET', path: `/users/${id}` }),
    200,
    'reading the seeded administrator',
  );
  need(
    await ctx.http({
      target: 'keycloak',
      method: 'PUT',
      path: `/users/${id}`,
      body: { ...current, requiredActions: [] },
    }),
    204,
    'completing the first login of the seeded administrator',
  );
  need(
    await ctx.http({
      target: 'keycloak',
      method: 'PUT',
      path: `/users/${id}/reset-password`,
      body: { type: 'password', value: password, temporary: false },
    }),
    204,
    'setting the password of the seeded administrator',
  );
  ctx.log(`  The seeded administrator ${username} now has the password of SAR_ADMIN_PASSWORD.`);
  need(await ctx.http({ target: 'login', username, password }), 200, `login of ${username}`);
}

/** Creates the Keycloak account if it is missing, otherwise sets its password; then logs in and provisions the profile (`/v1/me`). */
async function ensureAccount(ctx, account, password) {
  let id = await keycloakUserId(ctx, account.username);
  let created = false;
  if (!id) {
    const response = await ctx.http({
      target: 'keycloak',
      method: 'POST',
      path: '/users',
      body: {
        username: account.username,
        enabled: true,
        attributes: { displayName: [account.displayName], phone: [account.phone] },
        credentials: [{ type: 'password', value: password, temporary: false }],
      },
    });
    need(response, 201, `creating the account ${account.username}`);
    id = response.location?.split('/').pop();
    created = true;
  } else {
    need(
      await ctx.http({
        target: 'keycloak',
        method: 'PUT',
        path: `/users/${id}/reset-password`,
        body: { type: 'password', value: password, temporary: false },
      }),
      204,
      `setting the password of ${account.username}`,
    );
  }
  need(
    await ctx.http({ target: 'login', username: account.username, password }),
    200,
    `login of ${account.username}`,
  );
  const me = need(
    await ctx.http({ target: 'edge', method: 'GET', path: '/v1/me', as: account.username }),
    200,
    `/v1/me of ${account.username}`,
  );
  return { userId: me.user?.userId ?? id, created };
}

async function readUser(ctx, userId) {
  return need(
    await ctx.http({
      target: 'edge',
      method: 'GET',
      path: `/v1/users/${userId}`,
      as: ctx.admin.username,
    }),
    200,
    'reading the user',
  );
}

async function changeRoles(ctx, userId, change) {
  const user = await readUser(ctx, userId);
  const roles = change(user.globalRoles ?? []);
  if (roles === undefined) return false;
  need(
    await ctx.http({
      target: 'edge',
      method: 'PUT',
      path: `/v1/users/${userId}/roles`,
      as: ctx.admin.username,
      body: { roles, expectedVersion: user.version },
    }),
    200,
    'changing the roles',
  );
  return true;
}

async function changeQualifications(ctx, userId, change) {
  const user = await readUser(ctx, userId);
  const codes = change(
    (user.qualifications ?? []).map((q) => q.code),
    user,
  );
  if (codes === undefined) return { changed: false, user };
  const updated = need(
    await ctx.http({
      target: 'edge',
      method: 'PUT',
      path: `/v1/users/${userId}/qualifications`,
      as: ctx.admin.username,
      body: { codes, expectedVersion: user.version },
    }),
    200,
    'changing the qualifications',
  );
  return { changed: true, user: updated };
}

const acceptsJoins = (incident) =>
  incident.state === 'open' && incident.subStatus !== 'demobilizing';

async function readIncident(ctx, incidentId, as) {
  const response = await whileForbidden(ctx, () =>
    ctx.http({ target: 'edge', method: 'GET', path: `/v1/incidents/${incidentId}`, as }),
  );
  if (response.status === 404) return undefined;
  return need(response, 200, 'reading the incident').incident;
}

async function ensureIncident(ctx, previous, options, as) {
  if (previous?.incidentId) {
    const incident = await readIncident(ctx, previous.incidentId, as);
    if (incident && acceptsJoins(incident)) {
      const center = incident.primaryReferencePoint;
      if (center && (center.lat !== options.lat || center.lon !== options.lon)) {
        ctx.log(
          `  The reused incident keeps its center (${center.lat}, ${center.lon}); run --reset first to open one at a new place.`,
        );
      }
      let version = incident.version;
      if (incident.searchAreaShape?.radiusM !== options.radiusM) {
        version = (await setRadius(ctx, incident.incidentId, options.radiusM, version, as)).version;
      }
      return {
        incident: { ...incident, version },
        reused: true,
        created: previous.created === true,
      };
    }
    ctx.log(
      incident
        ? `  The last incident (${incident.name}) no longer accepts joins (${incident.state}${incident.subStatus ? `, ${incident.subStatus}` : ''}); opening a new one.`
        : '  The last incident was not found; opening a new one.',
    );
  }
  const opened = need(
    await whileForbidden(ctx, () =>
      ctx.http({
        target: 'edge',
        method: 'POST',
        path: '/v1/incidents',
        as,
        body: {
          name: options.name,
          mode: 'exercise',
          primaryReferencePoint: { lat: options.lat, lon: options.lon },
        },
      }),
    ),
    201,
    'opening the incident',
  );
  const changed = await setRadius(ctx, opened.incidentId, options.radiusM, opened.version, as);
  return { incident: { ...opened, ...changed }, reused: false, created: true };
}

async function setRadius(ctx, incidentId, radiusM, expectedVersion, as) {
  return need(
    await ctx.http({
      target: 'edge',
      method: 'PUT',
      path: `/v1/incidents/${incidentId}/search-area`,
      as,
      body: { shape: { type: 'circle', radiusM }, expectedVersion },
    }),
    200,
    'setting the search area',
  );
}

function context(deps) {
  return {
    log: () => {},
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    roleWaitMs: 20_000,
    ...deps,
  };
}

/**
 * Prepares (or reuses) the demo. `state` is what the last run saved (or undefined); returns the new state.
 * deps: { http, admin: { username, password }, edgeUrl, password?, log?, sleep?, now?, roleWaitMs? }
 */
export async function prepare(deps, options, state) {
  const ctx = context(deps);
  let previous = state?.formatVersion === STATE_FORMAT ? state : undefined;
  if (previous && previous.edgeUrl !== ctx.edgeUrl) {
    ctx.log(`  The saved state belongs to ${previous.edgeUrl}; starting fresh for ${ctx.edgeUrl}.`);
    previous = { password: previous.password };
  }
  const password = ctx.password ?? previous?.password ?? generatePassword();
  if (password.length < 8)
    throw new FieldDemoError('the demo password needs at least 8 characters');

  await loginAdmin(ctx);

  const { controller, field } = DEMO_ACCOUNTS;
  const controllerAccount = await ensureAccount(ctx, controller, password);
  const grantedRole = await changeRoles(ctx, controllerAccount.userId, (roles) =>
    roles.includes(controller.role) ? undefined : [...roles, controller.role],
  );
  ctx.log(
    `  ${controller.username}: ${controllerAccount.created ? 'created' : 'reused'}, ${grantedRole ? 'Exercise Controller granted' : 'already Exercise Controller'}`,
  );

  const fieldAccount = await ensureAccount(ctx, field, password);
  const trained = await changeQualifications(ctx, fieldAccount.userId, (codes, user) =>
    TRUSTED_LEVELS.includes(user.trustLevel) ? undefined : [...codes, 'trained'],
  );
  ctx.log(
    `  ${field.username}: ${fieldAccount.created ? 'created' : 'reused'}, ${trained.changed ? 'Trained granted' : `already ${trained.user.trustLevel}`}`,
  );

  const { incident, reused, created } = await ensureIncident(
    ctx,
    previous?.incident,
    options,
    controller.username,
  );
  ctx.log(`  incident: ${reused ? 'reused' : 'opened'} ${incident.incidentId}`);
  if (trained.user.currentIncidentId && trained.user.currentIncidentId !== incident.incidentId) {
    ctx.log(
      `  Warning: ${field.username} still has an active participation in incident ${trained.user.currentIncidentId}; a join is refused (participation.already-active) until it checks out or that incident is closed.`,
    );
  }

  return {
    formatVersion: STATE_FORMAT,
    edgeUrl: ctx.edgeUrl,
    password,
    incident: {
      incidentId: incident.incidentId,
      name: incident.name ?? options.name,
      lat: incident.primaryReferencePoint?.lat ?? options.lat,
      lon: incident.primaryReferencePoint?.lon ?? options.lon,
      radiusM: options.radiusM,
      created,
      reused,
    },
    controller: {
      username: controller.username,
      userId: controllerAccount.userId,
      createdAccount: controllerAccount.created || previous?.controller?.createdAccount === true,
      grantedRole: grantedRole || previous?.controller?.grantedRole === true,
    },
    field: {
      username: field.username,
      userId: fieldAccount.userId,
      createdAccount: fieldAccount.created || previous?.field?.createdAccount === true,
      grantedTrained: trained.changed || previous?.field?.grantedTrained === true,
    },
  };
}

/**
 * Undoes what `prepare` did, using only the saved state: closes the incident it opened (with an override when participants are still
 * active), removes the role and the qualification it granted. The accounts stay (identity has no deletion, OQ-134), so a later run
 * reuses them. Returns the new state.
 */
export async function reset(deps, state) {
  const ctx = context(deps);
  if (state?.formatVersion !== STATE_FORMAT) {
    ctx.log('  Nothing to reset: no saved state of this command.');
    return state;
  }
  await loginAdmin(ctx);
  const next = structuredClone(state);
  const { controller, field } = DEMO_ACCOUNTS;

  if (state.incident?.created) {
    need(
      await ctx.http({ target: 'login', username: controller.username, password: state.password }),
      200,
      `login of ${controller.username}`,
    );
    const incident = await readIncident(ctx, state.incident.incidentId, controller.username);
    if (incident?.state === 'open') {
      const close = (override) =>
        ctx.http({
          target: 'edge',
          method: 'POST',
          path: `/v1/incidents/${incident.incidentId}/close`,
          as: controller.username,
          body: { outcome: 'exercise', expectedVersion: incident.version, ...override },
        });
      let closed = await close({});
      if (
        closed.status === 409 &&
        closed.data?.reasonCode === 'incident.accountability-not-empty'
      ) {
        closed = await close({
          override: { reason: 'Field demo reset (tools/demo field-demo --reset)' },
        });
      }
      need(closed, 200, 'closing the incident');
      ctx.log(`  incident ${incident.incidentId} closed`);
    } else {
      ctx.log(
        `  incident ${state.incident.incidentId} is already ${incident ? incident.state : 'gone'}`,
      );
    }
    next.incident = null;
  } else if (state.incident) {
    next.incident = null;
  }

  if (state.controller?.grantedRole) {
    await changeRoles(ctx, state.controller.userId, (roles) =>
      roles.includes(controller.role) ? roles.filter((r) => r !== controller.role) : undefined,
    );
    next.controller.grantedRole = false;
    ctx.log(`  ${controller.username}: Exercise Controller removed`);
  }
  if (state.field?.grantedTrained) {
    await changeQualifications(ctx, state.field.userId, (codes) =>
      codes.includes('trained') ? codes.filter((c) => c !== 'trained') : undefined,
    );
    next.field.grantedTrained = false;
    ctx.log(`  ${field.username}: Trained removed`);
  }
  return next;
}

/** What the Product Owner types or opens next. */
export function summary(state, { c2Url, fieldUrl }) {
  const { incident, controller, field, password } = state;
  return `
Live field demo ready (docs/backlog/sprint-08.md section 5, steps 14 to 18).

  Incident:  ${incident.name}  (Exercise, accepting joins; ${incident.reused ? 'reused' : 'opened now'})
             search area: circle of ${incident.radiusM} m around ${incident.lat}, ${incident.lon}
  C2:        ${c2Url}/incidents/${incident.incidentId}
             sign in as ${controller.username} (Exercise Controller), password ${password}
  Phone:     ${fieldUrl ?? 'the field app built with VITE_FIELD_GATEWAY=http (docs/runbooks/field-web-demo.md, S8-07)'}
             sign in as ${field.username} (Trained), password ${password}
             then join "${incident.name}"
  Undo:      node tools/demo/src/field-demo.mjs --reset
`;
}
