import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ensureClients,
  mergeClient,
  newFieldWebClient,
  wantedClientSettings,
} from './keycloak-clients.mjs';

const origins = {
  fieldOrigin: 'https://pc.tail.ts.net:8446/',
  c2Origin: 'https://pc.tail.ts.net',
  edgeOrigin: 'https://pc.tail.ts.net:8443',
};

test('the wanted settings hold the local and the public origins once', () => {
  const wanted = wantedClientSettings({ ...origins, fieldOrigin: 'http://localhost:5174' });
  assert.deepEqual(wanted['field-web'].webOrigins, [
    'http://localhost:5174',
    'http://127.0.0.1:5174',
  ]);
  const tailnet = wantedClientSettings(origins);
  assert.ok(tailnet['field-web'].redirectUris.includes('https://pc.tail.ts.net:8446/*'));
  assert.ok(tailnet['c2-web'].webOrigins.includes('https://pc.tail.ts.net:8443'));
});

test('merge adds only what is missing, keeps other origins, and is then a no-op', () => {
  const wanted = wantedClientSettings(origins)['field-web'];
  const client = {
    id: 'k1',
    clientId: 'field-web',
    redirectUris: ['http://localhost:5174/*', 'https://old.ts.net:8446/*'],
    webOrigins: ['http://localhost:5174'],
    attributes: { 'post.logout.redirect.uris': 'http://localhost:5174/*', other: 'x' },
  };
  const merged = mergeClient(client, wanted);
  assert.ok(merged.redirectUris.includes('https://old.ts.net:8446/*'));
  assert.ok(merged.redirectUris.includes('https://pc.tail.ts.net:8446/*'));
  assert.equal(merged.attributes.other, 'x');
  assert.match(merged.attributes['post.logout.redirect.uris'], /pc\.tail\.ts\.net:8446\/\*/);
  assert.equal(mergeClient(merged, wanted), undefined);
});

test('a missing field-web client is created as in the realm file', () => {
  const client = newFieldWebClient(wantedClientSettings(origins)['field-web']);
  assert.equal(client.publicClient, true);
  assert.equal(client.directAccessGrantsEnabled, false);
  assert.equal(client.attributes['pkce.code.challenge.method'], 'S256');
  assert.equal(client.protocolMappers[0].config['included.custom.audience'], 'sar-api');
});

/** A fake Keycloak admin API over an in-memory client list. */
function fakeAdmin(clients) {
  const calls = [];
  const admin = async (method, path, body) => {
    calls.push(method + ' ' + path);
    const json = (status, value) => ({ status, json: async () => value });
    if (method === 'GET') {
      const clientId = decodeURIComponent(path.split('clientId=')[1]);
      return json(
        200,
        clients.filter((c) => c.clientId === clientId),
      );
    }
    if (method === 'POST') {
      clients.push({ ...body, id: 'new-' + body.clientId });
      return json(201);
    }
    const id = path.split('/').pop();
    clients[clients.findIndex((c) => c.id === id)] = body;
    return json(204);
  };
  return { admin, calls, clients };
}

test('ensureClients creates, then updates, then leaves the clients unchanged', async () => {
  const fake = fakeAdmin([
    { id: 'c2', clientId: 'c2-web', redirectUris: ['http://localhost:5173/*'], webOrigins: [] },
  ]);
  assert.deepEqual(await ensureClients(fake.admin, origins), [
    'field-web: created',
    'c2-web: updated',
  ]);
  assert.deepEqual(await ensureClients(fake.admin, origins), [
    'field-web: unchanged',
    'c2-web: unchanged',
  ]);
  assert.equal(fake.calls.filter((call) => !call.startsWith('GET')).length, 2);
});

test('ensureClients refuses a realm without the c2-web client', async () => {
  const fake = fakeAdmin([]);
  await assert.rejects(ensureClients(fake.admin, origins), /no client c2-web/);
});
