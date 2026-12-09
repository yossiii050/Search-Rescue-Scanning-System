// Live check of a running Keycloak with the realm `sar` imported (S4-02 AC 2-4):
//   docker compose -f deploy/compose/compose.yaml --profile infra up -d --wait
//   node tools/keycloak-check/src/live-check.mjs
// Tokens through PKCE (field-test) and client credentials (simulator), token lifetime, registration rules
// (the user profile that guards the hosted registration page also guards the admin API), brute-force delay.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

// Keycloak is served under /auth (S4-11); KEYCLOAK_URL can point at the edge gateway instead (http://localhost:5000).
const base = process.env.KEYCLOAK_URL ?? 'http://localhost:8081';
const realmUrl = `${base}/auth/realms/sar`;
const oidc = `${realmUrl}/protocol/openid-connect`;
const adminUser = process.env.KEYCLOAK_ADMIN ?? 'admin';
const adminPassword = process.env.KEYCLOAK_ADMIN_PASSWORD ?? 'admin_dev_password';
const simulatorSecret = process.env.SIMULATOR_CLIENT_SECRET ?? 'simulator_dev_secret';
const redirectUri = 'http://localhost:5173/callback';

const form = (data) => new URLSearchParams(data).toString();
const post = (url, data, headers = {}) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: form(data),
    redirect: 'manual',
  });
const decode = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
const results = [];
const step = async (name, fn) => {
  await fn();
  results.push(name);
  console.log(`ok  ${name}`);
};

async function adminToken() {
  const response = await post(`${base}/auth/realms/master/protocol/openid-connect/token`, {
    grant_type: 'password',
    client_id: 'admin-cli',
    username: adminUser,
    password: adminPassword,
  });
  assert.equal(response.status, 200, 'admin login');
  return (await response.json()).access_token;
}
const admin = async (token, method, path, body) =>
  fetch(`${base}/auth/admin/realms/sar${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

const unique = Date.now().toString(36);
const username = `check-${unique}`;
const password = 'Correct-Horse-1';
const newUser = (extra = {}) => ({
  username,
  enabled: true,
  attributes: { displayName: ['Check User'], phone: ['+972501234567'] },
  credentials: [{ type: 'password', value: password, temporary: false }],
  ...extra,
});

const token = await adminToken();

await step('realm is imported and the discovery document answers', async () => {
  const discovery = await (await fetch(`${realmUrl}/.well-known/openid-configuration`)).json();
  assert.equal(discovery.issuer, realmUrl);
});

await step('client credentials: simulator gets a 5-minute access token', async () => {
  const response = await post(`${oidc}/token`, {
    grant_type: 'client_credentials',
    client_id: 'simulator',
    client_secret: simulatorSecret,
  });
  assert.equal(response.status, 200);
  const claims = decode((await response.json()).access_token);
  assert.equal(claims.exp - claims.iat, 300);
  assert.equal(claims.azp, 'simulator');
  assert.ok([claims.aud].flat().includes('sar-api'));
  const wrong = await post(`${oidc}/token`, {
    grant_type: 'client_credentials',
    client_id: 'simulator',
    client_secret: 'wrong',
  });
  assert.equal(wrong.status, 401);
});

await step(
  'registration rules: missing display name, missing or malformed phone, duplicate login are rejected',
  async () => {
    const noName = await admin(
      token,
      'POST',
      '/users',
      newUser({ username: `${username}-a`, attributes: { phone: ['+972501234567'] } }),
    );
    assert.equal(noName.status, 400);
    const noPhone = await admin(
      token,
      'POST',
      '/users',
      newUser({ username: `${username}-b`, attributes: { displayName: ['X'] } }),
    );
    assert.equal(noPhone.status, 400);
    const badPhone = await admin(
      token,
      'POST',
      '/users',
      newUser({
        username: `${username}-c`,
        attributes: { displayName: ['X'], phone: ['050-1234567'] },
      }),
    );
    assert.equal(badPhone.status, 400);
    const created = await admin(token, 'POST', '/users', newUser());
    assert.equal(created.status, 201);
    const duplicate = await admin(token, 'POST', '/users', newUser());
    assert.equal(duplicate.status, 409);
  },
);

await step(
  'hosted registration page: rejects a missing display name or phone, accepts a full form and logs in at once',
  async () => {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authUrl = `${oidc}/auth?${form({ client_id: 'field-test', response_type: 'code', scope: 'openid', redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 'r' })}`;
    const page = await fetch(authUrl, { redirect: 'manual' });
    const cookies = page.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const html = await page.text();
    const link = /href="([^"]*login-actions\/registration[^"]*)"/
      .exec(html)?.[1]
      .replaceAll('&amp;', '&');
    assert.ok(link, 'registration link');
    const registration = await fetch(new URL(link, base).toString(), {
      headers: { cookie: cookies },
      redirect: 'manual',
    });
    const action = /action="([^"]+)"/.exec(await registration.text())?.[1].replaceAll('&amp;', '&');
    assert.ok(action, 'registration form');
    const fields = {
      username: `${username}-reg`,
      password: 'Correct-Horse-2',
      'password-confirm': 'Correct-Horse-2',
    };
    // Each response carries a fresh form action (the session code is single use).
    const submit = async (url, data) => {
      const response = await post(url, data, { cookie: cookies });
      const body = response.status === 200 ? await response.text() : '';
      return {
        status: response.status,
        location: response.headers.get('location'),
        next: /action="([^"]+)"/.exec(body)?.[1].replaceAll('&amp;', '&'),
      };
    };
    const withoutName = await submit(action, { ...fields, phone: '+972501234568' });
    assert.equal(
      withoutName.status,
      200,
      `form shown again (got ${withoutName.status} ${withoutName.location})`,
    );
    const withoutPhone = await submit(withoutName.next, { ...fields, displayName: 'Reg User' });
    assert.equal(
      withoutPhone.status,
      200,
      `form shown again (got ${withoutPhone.status} ${withoutPhone.location})`,
    );
    const ok = await submit(withoutPhone.next, {
      ...fields,
      displayName: 'Reg User',
      phone: '+972501234568',
    });
    assert.equal(ok.status, 302, 'registered and logged in');
    assert.ok(new URL(ok.location).searchParams.get('code'), 'authorization code (FR-101 AC 4)');
  },
);

await step('PKCE: field-test logs in through the hosted page and exchanges the code', async () => {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authUrl = `${oidc}/auth?${form({ client_id: 'field-test', response_type: 'code', scope: 'openid', redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 'x' })}`;
  const page = await fetch(authUrl, { redirect: 'manual' });
  assert.equal(page.status, 200);
  const cookies = page.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const html = await page.text();
  const action = /action="([^"]+)"/.exec(html)?.[1].replaceAll('&amp;', '&');
  assert.ok(action, 'login form found');
  const login = await post(action, { username, password }, { cookie: cookies });
  assert.equal(login.status, 302);
  const code = new URL(login.headers.get('location')).searchParams.get('code');
  assert.ok(code, 'authorization code');
  const exchange = await post(`${oidc}/token`, {
    grant_type: 'authorization_code',
    client_id: 'field-test',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
  });
  assert.equal(exchange.status, 200);
  const claims = decode((await exchange.json()).access_token);
  assert.equal(claims.exp - claims.iat, 300);
  assert.ok(claims.sub);
  const missing = await fetch(
    authUrl.replace(/&code_challenge=[^&]+&code_challenge_method=S256/, ''),
    { redirect: 'manual' },
  );
  assert.notEqual(missing.status, 200, 'PKCE is required');
});

await step(
  'field-web (S8-06): prompt=create opens the registration page; PKCE login to the app root with the sar-api audience',
  async () => {
    const fieldRedirect = process.env.FIELD_PUBLIC_ORIGIN
      ? `${process.env.FIELD_PUBLIC_ORIGIN}/`
      : 'http://localhost:5174/';
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const params = {
      client_id: 'field-web',
      response_type: 'code',
      scope: 'openid',
      redirect_uri: fieldRedirect,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'f',
    };
    const register = await fetch(`${oidc}/auth?${form({ ...params, prompt: 'create' })}`, {
      redirect: 'manual',
    });
    assert.equal(register.status, 200, 'registration page');
    assert.match(await register.text(), /name="password-confirm"/, 'registration form');
    const page = await fetch(`${oidc}/auth?${form(params)}`, { redirect: 'manual' });
    assert.equal(page.status, 200);
    const cookies = page.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const action = /action="([^"]+)"/.exec(await page.text())?.[1].replaceAll('&amp;', '&');
    assert.ok(action, 'login form found');
    const login = await post(action, { username, password }, { cookie: cookies });
    assert.equal(login.status, 302);
    const back = new URL(login.headers.get('location'));
    assert.equal(`${back.origin}${back.pathname}`, fieldRedirect);
    const exchange = await post(
      `${oidc}/token`,
      {
        grant_type: 'authorization_code',
        client_id: 'field-web',
        code: back.searchParams.get('code'),
        code_verifier: verifier,
        redirect_uri: fieldRedirect,
      },
      { origin: new URL(fieldRedirect).origin },
    );
    assert.equal(exchange.status, 200);
    assert.equal(
      exchange.headers.get('access-control-allow-origin'),
      new URL(fieldRedirect).origin,
      'CORS for the field origin',
    );
    const tokens = await exchange.json();
    assert.ok(tokens.refresh_token, 'refresh token for renewal');
    const claims = decode(tokens.access_token);
    assert.equal(claims.azp, 'field-web');
    assert.ok([claims.aud].flat().includes('sar-api'));
    const elsewhere = await fetch(
      `${oidc}/auth?${form({ ...params, redirect_uri: 'https://evil.example/' })}`,
      { redirect: 'manual' },
    );
    assert.notEqual(elsewhere.status, 302, 'no redirect to an unknown origin');
  },
);

await step('session idle timeouts: C2 8 h, mobile 24 h', async () => {
  const clients = await (await admin(token, 'GET', '/clients')).json();
  const idle = (id) =>
    clients.find((c) => c.clientId === id).attributes['client.session.idle.timeout'];
  assert.equal(idle('c2-web'), '28800');
  assert.equal(idle('mobile'), '86400');
});

await step('brute force: after 5 wrong passwords the correct one is delayed', async () => {
  const attempt = (pw) =>
    post(`${oidc}/token`, {
      grant_type: 'password',
      client_id: 'field-test',
      username,
      password: pw,
    });
  for (let i = 0; i < 5; i += 1) assert.equal((await attempt('Wrong-Password-9')).status, 401);
  const delayed = await attempt(password);
  assert.notEqual(delayed.status, 200);
});

console.log(`\n${results.length} checks passed`);
