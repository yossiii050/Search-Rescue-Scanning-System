// Development only (S9-08). Makes the `field-web` and `c2-web` clients of realm `sar` accept the public origins of
// deploy/compose/.env, through the Keycloak admin API, as deploy/keycloak/scripts/add-field-web-client.sh and
// add-c2-origin.sh do with kcadm. A realm is imported only on a new `keycloak-db` volume, so an older volume misses a
// changed origin (or the whole `field-web` client). Idempotent: it only adds what is missing and never removes an
// entry, so a second run changes nothing. Same settings as deploy/keycloak/realm-sar.json.

const LOCAL_FIELD = ['http://localhost:5174', 'http://127.0.0.1:5174'];
const LOCAL_C2 = ['http://localhost:5173', 'http://localhost:5000', 'http://127.0.0.1:5173'];

const unique = (values) => [...new Set(values.filter(Boolean))];
const trimOrigin = (origin) => origin?.replace(/\/$/, '');

/** The redirect URIs, web origins, and post-logout URIs each client needs for the given public origins. */
export function wantedClientSettings({ fieldOrigin, c2Origin, edgeOrigin }) {
  const field = unique([...LOCAL_FIELD, trimOrigin(fieldOrigin)]);
  const c2 = unique([...LOCAL_C2, trimOrigin(c2Origin), trimOrigin(edgeOrigin)]);
  return {
    'field-web': {
      redirectUris: field.map((origin) => origin + '/*'),
      webOrigins: field,
      postLogoutRedirectUris: field.map((origin) => origin + '/*'),
    },
    'c2-web': {
      redirectUris: c2.map((origin) => origin + '/*'),
      webOrigins: c2,
    },
  };
}

/**
 * The client representation with the wanted entries added, or `undefined` when nothing is missing. Existing entries
 * are kept in their order (another origin may still be in use).
 */
export function mergeClient(client, wanted) {
  const add = (current, extra) => {
    const list = current ?? [];
    const missing = extra.filter((value) => !list.includes(value));
    return { list: [...list, ...missing], changed: missing.length > 0 };
  };
  const redirects = add(client.redirectUris, wanted.redirectUris);
  const origins = add(client.webOrigins, wanted.webOrigins);
  const attributes = { ...(client.attributes ?? {}) };
  let logoutChanged = false;
  if (wanted.postLogoutRedirectUris) {
    const current = (attributes['post.logout.redirect.uris'] ?? '').split('##').filter(Boolean);
    const logout = add(current, wanted.postLogoutRedirectUris);
    logoutChanged = logout.changed;
    attributes['post.logout.redirect.uris'] = logout.list.join('##');
  }
  if (!redirects.changed && !origins.changed && !logoutChanged) return undefined;
  return { ...client, redirectUris: redirects.list, webOrigins: origins.list, attributes };
}

/** The `field-web` client as in realm-sar.json, for a realm imported before it existed. */
export function newFieldWebClient(wanted) {
  return {
    clientId: 'field-web',
    name: 'Field web app (interim field client, ADR-0026)',
    enabled: true,
    publicClient: true,
    protocol: 'openid-connect',
    standardFlowEnabled: true,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false,
    redirectUris: wanted.redirectUris,
    webOrigins: wanted.webOrigins,
    attributes: {
      'pkce.code.challenge.method': 'S256',
      'post.logout.redirect.uris': wanted.postLogoutRedirectUris.join('##'),
      'client.session.idle.timeout': '86400',
    },
    protocolMappers: [
      {
        name: 'sar-api-audience',
        protocol: 'openid-connect',
        protocolMapper: 'oidc-audience-mapper',
        consentRequired: false,
        config: {
          'included.custom.audience': 'sar-api',
          'access.token.claim': 'true',
          'id.token.claim': 'false',
          'introspection.token.claim': 'true',
        },
      },
    ],
  };
}

/**
 * Applies the wanted settings with `admin(method, path, body)` (a fetch Response, see auth.mjs). Returns one line per
 * client: "created", "updated", or "unchanged".
 */
export async function ensureClients(admin, origins) {
  const wanted = wantedClientSettings(origins);
  const results = [];
  for (const clientId of ['field-web', 'c2-web']) {
    const found = await admin('GET', '/clients?clientId=' + encodeURIComponent(clientId));
    if (found.status !== 200) {
      throw new Error(
        'Reading the Keycloak client ' + clientId + ' answered ' + found.status + '.',
      );
    }
    const [client] = await found.json();
    if (!client) {
      if (clientId !== 'field-web') {
        throw new Error('The Keycloak realm sar has no client ' + clientId + '.');
      }
      const created = await admin('POST', '/clients', newFieldWebClient(wanted[clientId]));
      if (created.status !== 201) {
        throw new Error('Creating the Keycloak client field-web answered ' + created.status + '.');
      }
      results.push(clientId + ': created');
      continue;
    }
    const merged = mergeClient(client, wanted[clientId]);
    if (!merged) {
      results.push(clientId + ': unchanged');
      continue;
    }
    const updated = await admin('PUT', '/clients/' + client.id, merged);
    if (updated.status !== 204) {
      throw new Error(
        'Updating the Keycloak client ' + clientId + ' answered ' + updated.status + '.',
      );
    }
    results.push(clientId + ': updated');
  }
  return results;
}
