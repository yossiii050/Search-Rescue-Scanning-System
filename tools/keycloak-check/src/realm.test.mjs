// Static checks of the realm as code (S4-02, D6): token lifetimes, brute force, clients, user profile, no secrets.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const file = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'deploy',
  'keycloak',
  'realm-sar.json',
);
const realm = JSON.parse(readFileSync(file, 'utf8'));
const client = (id) => realm.clients.find((c) => c.clientId === id);
const profile = JSON.parse(
  realm.components['org.keycloak.userprofile.UserProfileProvider'][0].config[
    'kc.user.profile.config'
  ][0],
);
const attribute = (name) => profile.attributes.find((a) => a.name === name);

test('realm sar with the clients of D6 and the gateway client of S5-12', () => {
  assert.equal(realm.realm, 'sar');
  assert.deepEqual(realm.clients.map((c) => c.clientId).sort(), [
    'c2-web',
    'field-test',
    'field-web',
    'identity-admin',
    'mobile',
    'realtime-gateway',
    'simulator',
  ]);
});

test('access token 5 min, C2 idle 8 h, mobile idle 24 h (NFR-603)', () => {
  assert.equal(realm.accessTokenLifespan, 300);
  assert.equal(client('c2-web').attributes['client.session.idle.timeout'], '28800');
  assert.equal(client('mobile').attributes['client.session.idle.timeout'], '86400');
  assert.ok(realm.ssoSessionIdleTimeout >= 86400);
});

test('brute-force delay after 5 failures (NFR-604) and login events on (NFR-605)', () => {
  assert.equal(realm.bruteForceProtected, true);
  assert.equal(realm.failureFactor, 5);
  assert.ok(realm.waitIncrementSeconds > 0 && realm.permanentLockout === false);
  assert.equal(realm.eventsEnabled, true);
  assert.ok(
    realm.enabledEventTypes.includes('LOGIN') && realm.enabledEventTypes.includes('LOGIN_ERROR'),
  );
  assert.ok(realm.eventsExpiration >= 7 * 86400);
});

test('public clients use the authorization code flow with PKCE S256; no implicit flow', () => {
  for (const id of ['c2-web', 'field-web', 'mobile', 'field-test']) {
    const c = client(id);
    assert.equal(c.publicClient, true);
    assert.equal(c.attributes['pkce.code.challenge.method'], 'S256');
    assert.equal(c.implicitFlowEnabled, false);
  }
  assert.ok(
    realm.clients
      .filter((c) => c.directAccessGrantsEnabled)
      .map((c) => c.clientId)
      .every((id) => id === 'field-test'),
  );
});

test('field-web: origins from FIELD_PUBLIC_ORIGIN, the sar-api audience, idle 24 h (S8-06)', () => {
  const c = client('field-web');
  assert.equal(c.directAccessGrantsEnabled, false);
  assert.ok(c.redirectUris.includes('${FIELD_PUBLIC_ORIGIN}/*'));
  assert.ok(c.redirectUris.includes('http://localhost:5174/*'));
  assert.ok(c.webOrigins.includes('${FIELD_PUBLIC_ORIGIN}'));
  assert.ok(
    c.attributes['post.logout.redirect.uris'].split('##').includes('${FIELD_PUBLIC_ORIGIN}/*'),
  );
  assert.equal(c.attributes['client.session.idle.timeout'], '86400');
  assert.equal(
    c.protocolMappers.find((m) => m.protocolMapper === 'oidc-audience-mapper').config[
      'included.custom.audience'
    ],
    'sar-api',
  );
});

test('service clients use client credentials with secrets from the environment', () => {
  for (const id of ['simulator', 'identity-admin']) {
    const c = client(id);
    assert.equal(c.publicClient, false);
    assert.equal(c.serviceAccountsEnabled, true);
    assert.equal(c.standardFlowEnabled, false);
    assert.match(c.secret, /^\$\{[A-Z_]+\}$/);
  }
});

test('identity-admin has only the minimal realm-management roles', () => {
  const user = realm.users.find((u) => u.serviceAccountClientId === 'identity-admin');
  assert.deepEqual(user.clientRoles['realm-management'].sort(), [
    'manage-users',
    'query-users',
    'view-events',
    'view-realm',
    'view-users',
  ]);
});

test('registration requires display name and an E.164 phone (FR-101 AC 2)', () => {
  assert.equal(realm.registrationAllowed, true);
  assert.ok(attribute('displayName').required);
  assert.ok(attribute('phone').required);
  const pattern = new RegExp(attribute('phone').validations.pattern.pattern);
  assert.ok(pattern.test('+972501234567'));
  assert.ok(!pattern.test('050-1234567'));
  assert.equal(realm.resetPasswordAllowed, false); // ADR-0019 rule 13
});

test('no literal secret in the realm file', () => {
  const secrets = [];
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${path}/${i}`));
    else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'passwordPolicy') continue; // a policy, not a secret
        if (
          /secret|password|credentials/i.test(k) &&
          typeof v === 'string' &&
          !/^\$\{[A-Z_]+\}$/.test(v)
        )
          secrets.push(`${path}/${k}`);
        walk(v, `${path}/${k}`);
      }
    }
  };
  walk(realm, '');
  assert.deepEqual(secrets, []);
});
