// The `http(request)` function of field-demo-lib.mjs against the running stack. Requests:
//   { target: 'login', username, password }                       password grant of the development client `field-test` (auth.mjs)
//   { target: 'keycloak', method, path, body? }                   Keycloak admin API of the realm `sar` (development port)
//   { target: 'edge', method, path, body?, as: username }         public API through the edge gateway, with that user's token
// Answers { status, data, location }. Tokens and passwords never leave this module (NFR-602).

export function createHttpExecutor({ edgeUrl, keycloakUrl, keycloakAdmin, fetchImpl = fetch }) {
  const sessions = new Map(); // username -> { password, token }
  let adminToken;

  async function send(url, init) {
    const response = await fetchImpl(url, { redirect: 'manual', ...init });
    const text = await response.text();
    let data;
    try {
      data = text === '' ? undefined : JSON.parse(text);
    } catch {
      data = undefined;
    }
    return {
      status: response.status,
      data,
      location: response.headers.get('location') ?? undefined,
    };
  }

  const form = (data) => ({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data).toString(),
  });

  async function passwordGrant(username, password) {
    const response = await send(
      `${edgeUrl}/auth/realms/sar/protocol/openid-connect/token`,
      form({ grant_type: 'password', client_id: 'field-test', username, password }),
    );
    if (response.status === 200)
      sessions.set(username, { password, token: response.data.access_token });
    return { status: response.status };
  }

  async function keycloakToken(fresh) {
    if (adminToken && !fresh) return adminToken;
    const response = await send(
      `${keycloakUrl}/auth/realms/master/protocol/openid-connect/token`,
      form({
        grant_type: 'password',
        client_id: 'admin-cli',
        username: keycloakAdmin.username,
        password: keycloakAdmin.password,
      }),
    );
    if (response.status !== 200) {
      throw new Error(
        `Keycloak admin login answered ${response.status} (KEYCLOAK_ADMIN, KEYCLOAK_ADMIN_PASSWORD)`,
      );
    }
    adminToken = response.data.access_token;
    return adminToken;
  }

  const json = (method, token, body) => ({
    method,
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  return async function http(request) {
    switch (request.target) {
      case 'login':
        return passwordGrant(request.username, request.password);
      case 'keycloak': {
        const url = `${keycloakUrl}/auth/admin/realms/sar${request.path}`;
        let response = await send(url, json(request.method, await keycloakToken(), request.body));
        if (response.status === 401) {
          response = await send(url, json(request.method, await keycloakToken(true), request.body));
        }
        return response;
      }
      case 'edge': {
        const session = sessions.get(request.as);
        if (!session) throw new Error(`no login for ${request.as}`);
        const url = `${edgeUrl}${request.path}`;
        let response = await send(url, json(request.method, session.token, request.body));
        if (
          response.status === 401 &&
          (await passwordGrant(request.as, session.password)).status === 200
        ) {
          response = await send(
            url,
            json(request.method, sessions.get(request.as).token, request.body),
          );
        }
        return response;
      }
      default:
        throw new Error(`unknown target ${request.target}`);
    }
  };
}
