// @vitest-environment node
// S8-06: the Keycloak sign-in behind the session store (ADR-0007, ADR-0013): a fake OIDC client and a fake edge
// gateway answering `GET /v1/me` through the generated @sar/api-client; the core gating on the capabilities (AC 2).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { contractCheckedGateway } from '../../test/contracts';
import { createCore } from '../create-core';
import { demoFixture } from '../fixture/demo-fixture';
import { GatewayError } from '../gateway/field-gateway';
import { LoopbackFieldGateway } from '../gateway/loopback-gateway';
import { systemClock } from '../platform/clock';
import type { FieldCore, SessionUser } from '../types';
import {
  type OidcSessionClient,
  OidcSessionProvider,
  type OidcTokens,
} from './oidc-session-provider';

const ALL_CAPABILITIES = ['incidents.join', 'scan.operate', 'reports.critical.send'];
const NOA: SessionUser = { userId: 'u1', displayName: 'Noa Levi', capabilities: ALL_CAPABILITIES };

/** The OIDC client as the tests drive it: no browser, no redirects, calls recorded. */
class FakeOidcClient implements OidcSessionClient {
  tokens: OidcTokens | null = null;
  callback = false;
  callbackFails = false;
  renewed: OidcTokens | null = null;
  signoutFails = false;
  /** The real `signinRedirect` never settles: the page leaves. */
  redirectHangs = false;
  readonly calls: string[] = [];
  readonly saved: { user: SessionUser | null } = { user: null };
  private renewError: ((kind: 'refused' | 'network') => void) | null = null;

  getUser = () => Promise.resolve(this.tokens);
  isRedirectCallback = () => this.callback;
  signinRedirectCallback = () => {
    this.calls.push('callback');
    if (this.callbackFails) return Promise.reject(new Error('invalid state'));
    this.tokens = { accessToken: 'fresh', expired: false };
    return Promise.resolve(this.tokens);
  };
  signinRedirect = (options: { readonly register: boolean }) => {
    this.calls.push(options.register ? 'register' : 'sign-in');
    return this.redirectHangs ? new Promise<void>(() => undefined) : Promise.resolve();
  };
  signinSilent = () => {
    this.calls.push('silent');
    if (this.renewed) this.tokens = this.renewed;
    return this.renewed
      ? Promise.resolve(this.renewed)
      : Promise.reject(new Error('invalid_grant'));
  };
  signoutRedirect = () => {
    this.calls.push('sign-out');
    return this.signoutFails ? Promise.reject(new Error('offline')) : Promise.resolve();
  };
  removeUser = () => {
    this.calls.push('remove');
    this.tokens = null;
    return Promise.resolve();
  };
  onSilentRenewError(listener: (kind: 'refused' | 'network') => void) {
    this.renewError = listener;
    return () => (this.renewError = null);
  }
  failRenewal(kind: 'refused' | 'network') {
    this.renewError?.(kind);
  }
  readonly profile = {
    get: () => this.saved.user,
    set: (user: SessionUser | null) => (this.saved.user = user),
  };
}

interface MeAnswer {
  status: number;
  body?: unknown;
}

function meBody(capabilities: readonly string[], status = 'active') {
  return {
    user: {
      userId: 'u1',
      displayName: 'Noa Levi',
      status,
      globalRoles: [],
      qualifications: [],
      createdAt: '2026-12-01T08:00:00Z',
      updatedAt: '2026-12-01T08:00:00Z',
    },
    capabilities: [
      ...capabilities.map((capability) => ({ capability, scope: { kind: 'global' } })),
      // The same capability in another scope counts once (scopes are the server's to enforce, OQ-099).
      ...capabilities.slice(0, 1).map((capability) => ({
        capability,
        scope: { kind: 'incident', incidentId: 'i1' },
      })),
    ],
    capabilitiesVersion: 'v1',
  };
}

function problem(status: number, reasonCode: string): MeAnswer {
  return { status, body: { type: 'about:blank', title: 'x', status, reasonCode } };
}

let client: FakeOidcClient;
let answers: MeAnswer[];
let requests: { url: string; authorization: string | undefined }[];

function provider(): OidcSessionProvider {
  return new OidcSessionProvider({
    client,
    apiBaseUrl: 'http://edge.test/',
    fetch: (url, init) => {
      requests.push({
        url,
        authorization: (init?.headers as Record<string, string> | undefined)?.['Authorization'],
      });
      const answer = answers.shift();
      if (!answer) return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve(
        new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
          status: answer.status,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    },
  });
}

beforeEach(() => {
  client = new FakeOidcClient();
  answers = [];
  requests = [];
});

describe('OidcSessionProvider', () => {
  test('back from Keycloak: completes the code exchange, then reads /v1/me with the bearer token', async () => {
    client.callback = true;
    answers.push({ status: 200, body: meBody(ALL_CAPABILITIES) });
    expect(await provider().restore()).toEqual({ kind: 'signed-in', user: NOA });
    expect(client.calls).toEqual(['callback']);
    expect(requests).toEqual([{ url: 'http://edge.test/v1/me', authorization: 'Bearer fresh' }]);
    expect(client.saved.user).toEqual(NOA);
  });

  test('a code exchange that fails ends signed out with a reason', async () => {
    client.callback = true;
    client.callbackFails = true;
    expect(await provider().restore()).toEqual({
      kind: 'failed',
      reasonCode: 'auth.unauthenticated',
    });
  });

  test('a blocked user is not signed in and the tokens are dropped', async () => {
    client.callback = true;
    answers.push(problem(403, 'auth.user-blocked'));
    expect(await provider().restore()).toEqual({ kind: 'failed', reasonCode: 'auth.user-blocked' });
    expect(client.calls).toContain('remove');
    client.callback = true;
    answers.push({ status: 200, body: meBody(ALL_CAPABILITIES, 'blocked') });
    expect(await provider().restore()).toEqual({ kind: 'failed', reasonCode: 'auth.user-blocked' });
  });

  test('/v1/me unreachable or failing maps to the reason codes the app shows', async () => {
    client.callback = true;
    expect(await provider().restore()).toEqual({
      kind: 'failed',
      reasonCode: 'network.unavailable',
    });
    answers.push({ status: 503 });
    expect(await provider().restore()).toEqual({
      kind: 'failed',
      reasonCode: 'server.unavailable',
    });
  });

  test('a reload with a live token and a kept profile signs in at once and refreshes /v1/me', async () => {
    client.tokens = { accessToken: 'kept', expired: false };
    client.saved.user = NOA;
    answers.push({ status: 200, body: meBody(['incidents.join']) });
    const p = provider();
    const events: unknown[] = [];
    p.subscribe((event) => events.push(event));
    expect(await p.restore()).toEqual({ kind: 'signed-in', user: NOA });
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events[0]).toEqual({ type: 'user', user: { ...NOA, capabilities: ['incidents.join'] } });
  });

  test('a reload offline keeps the last /v1/me answer (ADR-0026 rule 6)', async () => {
    client.tokens = { accessToken: 'kept', expired: false };
    client.saved.user = NOA;
    const p = provider();
    const events: unknown[] = [];
    p.subscribe((event) => events.push(event));
    expect(await p.restore()).toEqual({ kind: 'signed-in', user: NOA });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    await Promise.resolve();
    expect(events).toEqual([]);
  });

  test('an expired token is renewed; when renewal fails the last user is kept as expired', async () => {
    client.tokens = { accessToken: 'old', expired: true };
    client.saved.user = NOA;
    expect(await provider().restore()).toEqual({
      kind: 'expired',
      reasonCode: 'auth.unauthenticated',
      user: NOA,
    });
    client.renewed = { accessToken: 'new', expired: false };
    answers.push({ status: 200, body: meBody(ALL_CAPABILITIES) });
    expect(await provider().restore()).toEqual({ kind: 'signed-in', user: NOA });
    expect(client.calls).toEqual(['silent', 'silent']);
  });

  test('no session kept: nothing to restore', async () => {
    expect(await provider().restore()).toEqual({ kind: 'none' });
    client.tokens = { accessToken: 'old', expired: true };
    expect(await provider().restore()).toEqual({ kind: 'none' });
  });

  test('sign-in and registration go to Keycloak; sign-out ends the Keycloak session', async () => {
    const p = provider();
    expect(await p.signIn({ register: false })).toEqual({ kind: 'redirected' });
    expect(await p.signIn({ register: true })).toEqual({ kind: 'redirected' });
    client.saved.user = NOA;
    await p.signOut();
    expect(client.calls).toEqual(['sign-in', 'register', 'sign-out']);
    expect(client.saved.user).toBeNull();
    client.signoutFails = true;
    await p.signOut();
    expect(client.calls.slice(-2)).toEqual(['sign-out', 'remove']);
  });

  test('a refused refresh ends the session as revoked; a network failure does not', () => {
    const p = provider();
    const events: unknown[] = [];
    p.subscribe((event) => events.push(event));
    client.failRenewal('network');
    client.failRenewal('refused');
    expect(events).toEqual([{ type: 'ended', reasonCode: 'session.revoked' }]);
  });
});

describe('the core on the Keycloak session', () => {
  const fixture = demoFixture();
  let loopback: LoopbackFieldGateway;
  let core: FieldCore;
  let unauthenticated: boolean;

  function start(): FieldCore {
    unauthenticated = false;
    const inner = contractCheckedGateway(loopback).gateway;
    core = createCore({
      gateway: {
        ...inner,
        listIncidents: async () => {
          if (unauthenticated) throw new GatewayError(401, 'auth.unauthenticated');
          return inner.listIncidents();
        },
      },
      clock: systemClock,
      session: provider(),
    });
    return core;
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-07T08:00:00.000Z'), toFake: ['Date'] });
    loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  });
  afterEach(() => {
    core.dispose();
    loopback.dispose();
    vi.useRealTimers();
  });

  const session = () => core.stores.session.getSnapshot();

  test('starts signing in, then signed in from the redirect back', async () => {
    client.callback = true;
    answers.push({ status: 200, body: meBody(ALL_CAPABILITIES) });
    start();
    expect(session()).toEqual({ status: 'signing-in' });
    await vi.waitFor(() => expect(session()).toEqual({ status: 'signed-in', user: NOA }));
  });

  test('a blocked user stays signed out with the reason to show', async () => {
    client.callback = true;
    answers.push(problem(403, 'auth.user-blocked'));
    start();
    await vi.waitFor(() =>
      expect(session()).toEqual({ status: 'signed-out', reasonCode: 'auth.user-blocked' }),
    );
  });

  test('signIn({ register }) leaves for the registration page and stays signing in', async () => {
    start();
    await vi.waitFor(() => expect(session()).toEqual({ status: 'signed-out' }));
    expect(await core.signIn({ register: true })).toEqual({ ok: true });
    expect(client.calls).toEqual(['register']);
    expect(session()).toEqual({ status: 'signing-in' });
  });

  test('a user without scan.operate cannot start a scan (AC 2)', async () => {
    client.callback = true;
    answers.push({
      status: 200,
      body: meBody(['incidents.join', 'reports.critical.send']),
    });
    start();
    await vi.waitFor(() => expect(session().status).toBe('signed-in'));
    const s = session();
    expect(s.status === 'signed-in' && s.user.capabilities).toEqual([
      'incidents.join',
      'reports.critical.send',
    ]);
    await core.refreshIncidents();
    core.selectIncident(fixture.incidents[0]!.incident.incidentId);
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: true });
    expect(core.stores.participation.getSnapshot().phase).toBe('participating');
    expect(await core.startScan()).toEqual({
      ok: false,
      reasonCode: 'command.capability-missing',
    });
  });

  test('a 401 renews the token; when renewal fails the session expires and keeps the user', async () => {
    client.callback = true;
    answers.push({ status: 200, body: meBody(ALL_CAPABILITIES) });
    start();
    await vi.waitFor(() => expect(session().status).toBe('signed-in'));
    client.renewed = { accessToken: 'again', expired: false };
    unauthenticated = true;
    await core.refreshIncidents();
    await vi.waitFor(() => expect(client.calls).toContain('silent'));
    await Promise.resolve();
    expect(session().status).toBe('signed-in');
    // Renewed, yet the server still answers 401: no endless renewals, the session ends.
    await core.refreshIncidents();
    await vi.waitFor(() =>
      expect(session()).toEqual({
        status: 'expired',
        reasonCode: 'auth.unauthenticated',
        user: NOA,
      }),
    );
    expect(client.calls.filter((call) => call === 'silent')).toHaveLength(1);
  });

  test('a 401 whose renewal fails expires the session and keeps the user', async () => {
    client.callback = true;
    answers.push({ status: 200, body: meBody(ALL_CAPABILITIES) });
    start();
    await vi.waitFor(() => expect(session().status).toBe('signed-in'));
    client.renewed = null;
    unauthenticated = true;
    await core.refreshIncidents();
    await vi.waitFor(() =>
      expect(session()).toEqual({
        status: 'expired',
        reasonCode: 'auth.unauthenticated',
        user: NOA,
      }),
    );
  });

  test('signing in again from expired keeps the user for critical actions; a pending redirect is no lock', async () => {
    client.callback = true;
    answers.push({ status: 200, body: meBody(ALL_CAPABILITIES) });
    start();
    await vi.waitFor(() => expect(session().status).toBe('signed-in'));
    await core.refreshIncidents();
    core.selectIncident(fixture.incidents[0]!.incident.incidentId);
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: true });
    client.failRenewal('refused');
    expect(session().status).toBe('expired');
    client.redirectHangs = true;
    void core.signIn();
    expect(session()).toEqual({ status: 'signing-in' });
    expect((await core.sendPriority('sos')).ok).toBe(true);
    // Back from the sign-in page without signing in: the user can try again.
    void core.signIn();
    expect(client.calls.filter((call) => call === 'sign-in')).toHaveLength(2);
    expect((await core.sendPriority('sos')).ok).toBe(true);
  });

  test('a revoked session expires and keeps the user; signing out is blocked while participating', async () => {
    client.callback = true;
    answers.push({ status: 200, body: meBody(ALL_CAPABILITIES) });
    start();
    await vi.waitFor(() => expect(session().status).toBe('signed-in'));
    await core.refreshIncidents();
    core.selectIncident(fixture.incidents[0]!.incident.incidentId);
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: true });
    expect(await core.signOut()).toEqual({ ok: false, reasonCode: 'session.check-out-first' });
    expect(client.calls).not.toContain('sign-out');
    client.failRenewal('refused');
    expect(session()).toEqual({ status: 'expired', reasonCode: 'session.revoked', user: NOA });
  });

  test('signing out ends the Keycloak session', async () => {
    client.callback = true;
    answers.push({ status: 200, body: meBody(ALL_CAPABILITIES) });
    start();
    await vi.waitFor(() => expect(session().status).toBe('signed-in'));
    expect(await core.signOut()).toEqual({ ok: true });
    expect(session()).toEqual({ status: 'signed-out' });
    expect(client.calls).toContain('sign-out');
  });
});
