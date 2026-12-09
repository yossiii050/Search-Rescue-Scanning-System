import { randomBytes, randomUUID } from 'node:crypto';
import {
  apiAs,
  completeFirstLogin,
  firstLoginPending,
  passwordGrant as passwordGrantOnce,
  registerUser,
  seededAdmin,
  userIdOf,
} from './auth.mjs';
import { waitFor } from './client.mjs';
import { retryWhileRateLimited } from './field-demo-lib.mjs';

/** A password grant that waits out the edge sign-in limit (429) instead of failing at once. */
const signIn = (username, password) =>
  retryWhileRateLimited(() => passwordGrantOnce(username, password));

const COMMANDER_USERNAME = process.env.SAR_FIELD_DEMO_COMMANDER_USERNAME ?? 'field-demo-commander';
const COMMANDER_DISPLAY_NAME = 'Sprint 8 demo controller';

function phoneNumber() {
  const digits = randomUUID().replace(/\D/g, '').slice(0, 7).padEnd(7, '0');
  return '+97254' + digits;
}

export async function getSeededAdminToken() {
  const adminId = await userIdOf(seededAdmin.username);
  if (!adminId) {
    throw new Error(
      'Seeded SAR administrator ' + seededAdmin.username + ' was not found in Keycloak.',
    );
  }
  // The live stack's administrator may have chosen their own password: never reset it after the first login.
  let login = await signIn(seededAdmin.username, seededAdmin.password);
  if (login.status !== 200 && (await firstLoginPending(adminId))) {
    await completeFirstLogin(adminId, seededAdmin.password);
    login = await signIn(seededAdmin.username, seededAdmin.password);
  }
  if (login.status === 429) {
    throw new Error(
      'The edge sign-in limit (30 per minute) is still reached: wait a minute and run again.',
    );
  }
  if (login.status !== 200) {
    throw new Error(
      'Seeded SAR administrator login answered ' +
        login.status +
        ': set SAR_ADMIN_PASSWORD to the password of ' +
        seededAdmin.username +
        '.',
    );
  }
  return login.body.access_token;
}

/** A random password for an account that the script resets on every run (never stored or printed). */
export const throwawayPassword = () => 'Sar-Probe-' + randomBytes(24).toString('base64url') + 'A9!';

/**
 * Creates or updates a Keycloak user with the given password, provisions its SAR profile, gives it exactly the
 * Trained qualification, and waits until its token carries the field capabilities. Returns the SAR user id and a
 * function that gets a fresh access token.
 */
export async function ensureTrainedUser({ adminToken, username, displayName, password }) {
  let userId = await userIdOf(username);
  if (userId) {
    await completeFirstLogin(userId, password);
  } else {
    userId = await registerUser(username, displayName, phoneNumber(), password);
  }

  const token = async () => {
    const login = await signIn(username, password);
    if (login.status !== 200) throw new Error(username + ' login answered ' + login.status + '.');
    return login.body.access_token;
  };

  const me = await apiAs(await token(), 'GET', '/v1/me');
  if (me.status !== 200) throw new Error('/v1/me for ' + username + ' answered ' + me.status + '.');
  userId = me.data?.user?.userId ?? userId;

  const identityUser = await apiAs(adminToken, 'GET', '/v1/users/' + userId);
  if (identityUser.status !== 200) {
    throw new Error(
      'Reading the identity profile of ' + username + ' answered ' + identityUser.status + '.',
    );
  }
  const qualifications =
    identityUser.data.qualifications?.map((qualification) => qualification.code) ?? [];
  if (qualifications.length !== 1 || qualifications[0] !== 'trained') {
    const assigned = await apiAs(adminToken, 'PUT', '/v1/users/' + userId + '/qualifications', {
      codes: ['trained'],
      expectedVersion: identityUser.data.version,
    });
    if (assigned.status !== 200) {
      throw new Error('Assigning the Trained qualification answered ' + assigned.status + '.');
    }
  }

  // One token for the waits: /v1/me reads the identity profile, and Operations reads its own projection of it, so the
  // token need not be renewed (the edge allows a few logins per minute only).
  const accessToken = await token();
  await waitFor(
    'Trained field capabilities of ' + username,
    async () => {
      const current = await apiAs(accessToken, 'GET', '/v1/me');
      const capabilities = new Set(
        (current.data?.capabilities ?? []).map((item) => item.capability),
      );
      if (
        current.status !== 200 ||
        current.data?.user?.trustLevel !== 'trained' ||
        !FIELD_CAPABILITIES.every((capability) => capabilities.has(capability))
      ) {
        return false;
      }
      return (await apiAs(accessToken, 'GET', '/v1/field/incidents')).status === 200;
    },
    20_000,
    500,
  );
  return { userId, accessToken, token };
}

/** What a Trained field user needs for M2 (join, scan, SOS). */
export const FIELD_CAPABILITIES = ['incidents.join', 'scan.operate', 'reports.critical.send'];

/**
 * Creates or updates an Incident Commander account and returns its access token. Its password is replaced on every
 * call; a caller that signs in on the hosted page (the live E2E) passes its own throwaway `password` and `username`.
 */
export async function ensureIncidentCommander(
  adminToken,
  {
    username = COMMANDER_USERNAME,
    displayName = COMMANDER_DISPLAY_NAME,
    password = throwawayPassword(),
  } = {},
) {
  let userId = await userIdOf(username);
  if (userId) {
    await completeFirstLogin(userId, password);
  } else {
    userId = await registerUser(username, displayName, phoneNumber(), password);
  }

  const login = await signIn(username, password);
  if (login.status !== 200) {
    throw new Error('Incident Commander demo account login answered ' + login.status + '.');
  }
  const me = await apiAs(login.body.access_token, 'GET', '/v1/me');
  if (me.status !== 200) {
    throw new Error('Incident Commander demo account /v1/me answered ' + me.status + '.');
  }

  if (!me.data.user.globalRoles?.includes('incident-commander')) {
    const identityUser = await apiAs(adminToken, 'GET', '/v1/users/' + userId);
    if (identityUser.status !== 200) {
      throw new Error(
        'Reading the Incident Commander identity profile answered ' + identityUser.status + '.',
      );
    }
    const assigned = await apiAs(adminToken, 'PUT', '/v1/users/' + userId + '/roles', {
      roles: ['incident-commander'],
      expectedVersion: identityUser.data.version,
    });
    if (assigned.status !== 200) {
      throw new Error('Assigning the Incident Commander role answered ' + assigned.status + '.');
    }
  }

  const accessToken = login.body.access_token;
  await waitFor(
    'Incident Commander capabilities',
    async () => {
      const meNow = await apiAs(accessToken, 'GET', '/v1/me');
      if (!meNow.data?.user?.globalRoles?.includes('incident-commander')) return false;
      return (await apiAs(accessToken, 'GET', '/v1/incidents?state=open')).status === 200;
    },
    20_000,
    500,
  );
  return accessToken;
}
