// Login and roles at the API level (Sprint 4): tokens of the Keycloak realm `sar` through the single origin of the edge gateway, and the
// Keycloak admin API for what a person does on the hosted pages (registration, the first password change). Development only: the
// `field-test` client allows the password grant, and the Keycloak admin account is a development default.
import { createHash, randomBytes } from 'node:crypto';
import { edgeUrl } from './client.mjs';
import './runtime-env.mjs';

/** Keycloak through the edge gateway: the issuer of the tokens is the public origin (S4-11). */
export const oidcUrl = `${edgeUrl}/auth/realms/sar/protocol/openid-connect`;
/** The Keycloak admin API is reached directly (development port), not through the edge gateway. */
export const keycloakUrl = (process.env.SAR_KEYCLOAK_URL ?? 'http://localhost:8081').replace(
  /\/$/,
  '',
);
const adminUser = process.env.KEYCLOAK_ADMIN ?? 'admin';
const adminPassword = process.env.KEYCLOAK_ADMIN_PASSWORD ?? 'admin_dev_password';
export const seededAdmin = {
  username: process.env.SAR_ADMIN_USERNAME ?? 'sar-admin',
  password: process.env.SAR_ADMIN_PASSWORD ?? 'Admin-Final-Pass-1',
};

const form = (data) => new URLSearchParams(data).toString();
const formPost = (url, data, headers = {}) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: form(data),
    redirect: 'manual',
  });

export const decode = (jwt) =>
  JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));

/** Password grant of the test client: the response as is (status and JSON body). */
export async function passwordGrant(username, password) {
  const response = await formPost(`${oidcUrl}/token`, {
    grant_type: 'password',
    client_id: 'field-test',
    username,
    password,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

export async function refreshGrant(refreshToken) {
  const response = await formPost(`${oidcUrl}/token`, {
    grant_type: 'refresh_token',
    client_id: 'field-test',
    refresh_token: refreshToken,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

/** A login through the hosted page with PKCE (S256), as the C2 and the mobile app do: code exchange for tokens. */
export async function pkceLogin(
  username,
  password,
  redirectUri = 'http://localhost:5173/callback',
) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authUrl = `${oidcUrl}/auth?${form({ client_id: 'field-test', response_type: 'code', scope: 'openid', redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 'demo' })}`;
  const page = await fetch(authUrl, { redirect: 'manual' });
  if (page.status !== 200) throw new Error(`login page answered ${page.status}`);
  const cookies = page.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const action = /action="([^"]+)"/.exec(await page.text())?.[1].replaceAll('&amp;', '&');
  if (!action) throw new Error('login form not found');
  const login = await formPost(action, { username, password }, { cookie: cookies });
  const code =
    login.status === 302 ? new URL(login.headers.get('location')).searchParams.get('code') : null;
  if (!code) throw new Error(`login was refused (${login.status})`);
  const exchange = await formPost(`${oidcUrl}/token`, {
    grant_type: 'authorization_code',
    client_id: 'field-test',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
  });
  if (exchange.status !== 200) throw new Error(`code exchange answered ${exchange.status}`);
  return exchange.json();
}

/** A call of the public APIs through the edge gateway with a bearer token. */
export async function apiAs(token, method, path, body) {
  const response = await fetch(`${edgeUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = text === '' ? undefined : JSON.parse(text);
  } catch {
    data = undefined;
  }
  return { status: response.status, data, reasonCode: data?.reasonCode };
}

async function adminToken() {
  const response = await formPost(
    `${keycloakUrl}/auth/realms/master/protocol/openid-connect/token`,
    {
      grant_type: 'password',
      client_id: 'admin-cli',
      username: adminUser,
      password: adminPassword,
    },
  );
  if (response.status !== 200) throw new Error(`Keycloak admin login answered ${response.status}`);
  return (await response.json()).access_token;
}

/** A call of the Keycloak admin API of realm `sar` (development admin account). */
export async function admin(method, path, body) {
  const token = await adminToken();
  return fetch(`${keycloakUrl}/auth/admin/realms/sar${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Registers a user the way the hosted page does (display name, phone, password); returns the Keycloak id. */
export async function registerUser(username, displayName, phone, password) {
  const response = await admin('POST', '/users', {
    username,
    enabled: true,
    attributes: { displayName: [displayName], phone: [phone] },
    credentials: [{ type: 'password', value: password, temporary: false }],
  });
  if (response.status !== 201) throw new Error(`registration answered ${response.status}`);
  return response.headers.get('location').split('/').pop();
}

export async function userIdOf(username) {
  const response = await admin('GET', `/users?username=${encodeURIComponent(username)}&exact=true`);
  const users = await response.json();
  return users[0]?.id;
}

/** True while the user still has to choose a password (the seeded administrator before its first login). */
export async function firstLoginPending(userId) {
  const user = await (await admin('GET', `/users/${userId}`)).json();
  return (user.requiredActions ?? []).includes('UPDATE_PASSWORD');
}

/** What the new administrator does at the first login: chooses a permanent password (the update-password action is cleared). */
export async function completeFirstLogin(userId, password) {
  const current = await (await admin('GET', `/users/${userId}`)).json();
  await admin('PUT', `/users/${userId}`, { ...current, requiredActions: [] });
  const reset = await admin('PUT', `/users/${userId}/reset-password`, {
    type: 'password',
    value: password,
    temporary: false,
  });
  if (reset.status !== 204) throw new Error(`password change answered ${reset.status}`);
}

/** A 401 here usually means the services rejected the token: its issuer is the origin it was fetched from, which must be EDGE_PUBLIC_ORIGIN. */
const tokenHint = (status) =>
  status === 401
    ? ` (the token was rejected: check that SAR_EDGE_URL, now ${edgeUrl}, equals EDGE_PUBLIC_ORIGIN in deploy/compose/.env)`
    : '';

/**
 * A user with a global role, as the Sprint 5 demo needs them (S5-19): the seeded administrator does its first login (what a person does), the user is
 * registered, provisioned by its first `/v1/me`, and given the role through the identity API; the role is waited for on the user's own token.
 * Returns the credentials and a function that gets a fresh access token.
 */
export async function provisionUser(role, label) {
  const unique = `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
  const password = 'Demo-Pass-Correct-1';
  const adminId = await userIdOf(seededAdmin.username);
  if (adminId) {
    // On a rerun the temporary password no longer exists; the permanent one is set again, which is harmless.
    await completeFirstLogin(adminId, seededAdmin.password);
  }
  const grantOf = async (username, pw) => {
    const grant = await passwordGrant(username, pw);
    if (grant.status !== 200) throw new Error(`login of ${username} answered ${grant.status}`);
    return grant.body.access_token;
  };
  const username = `${label}-${unique}`;
  const phone = `+97254${String(Math.floor(1000000 + Math.random() * 8999999))}`;
  const userId = await registerUser(username, `${label} ${unique}`, phone, password);
  const token = await grantOf(username, password);
  const me = await apiAs(token, 'GET', '/v1/me'); // provisions the profile (Casual, no roles)
  if (me.status !== 200) throw new Error(`/v1/me answered ${me.status}${tokenHint(me.status)}`);
  if (role) {
    const adminToken = await grantOf(seededAdmin.username, seededAdmin.password);
    const found = await apiAs(adminToken, 'GET', `/v1/users/${userId}`);
    if (found.status !== 200)
      throw new Error(`reading the user answered ${found.status}${tokenHint(found.status)}`);
    const user = found.data;
    const assigned = await apiAs(adminToken, 'PUT', `/v1/users/${userId}/roles`, {
      roles: [role],
      expectedVersion: user.version,
    });
    if (assigned.status !== 200)
      throw new Error(`role assignment answered ${assigned.status}${tokenHint(assigned.status)}`);
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const me = await apiAs(await grantOf(username, password), 'GET', '/v1/me');
      if (me.data?.user?.globalRoles?.includes(role)) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  return { username, userId, token: () => grantOf(username, password) };
}
