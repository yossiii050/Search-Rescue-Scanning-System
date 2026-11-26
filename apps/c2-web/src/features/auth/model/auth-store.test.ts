import { ApiError } from '@sar/api-client';
import type { Me } from '@sar/contracts';
import { describe, expect, it, vi } from 'vitest';
import meExample from '../../../../../../contracts/examples/identity.Me.example.json';
import type { Clock } from '../../../shared/lib/clock';
import { createAuthStore } from './auth-store';
import type { OidcSessionClient, OidcSessionUser } from './oidc-client';

const baseMe = meExample as unknown as Me;

function createManualClock() {
  let nowMs = 1_000_000;
  let nextId = 1;
  const timers = new Map<number, { due: number; fn: () => void }>();

  const clock: Clock = {
    now: () => nowMs,
    setTimeout: (fn, delayMs) => {
      const id = nextId++;
      timers.set(id, { due: nowMs + delayMs, fn });
      return () => {
        timers.delete(id);
      };
    },
  };

  const advance = async (ms: number) => {
    nowMs += ms;
    const ready = [...timers.entries()]
      .filter(([, t]) => t.due <= nowMs)
      .sort((a, b) => a[1].due - b[1].due);
    for (const [id, timer] of ready) {
      timers.delete(id);
      timer.fn();
      await Promise.resolve();
      await Promise.resolve();
    }
  };

  return { clock, advance };
}

function createFakeOidc(initialUser: OidcSessionUser | null = null) {
  let user = initialUser;
  const loadedListeners = new Set<(u: OidcSessionUser) => void>();
  const unloadedListeners = new Set<() => void>();
  const renewErrorListeners = new Set<(e: Error) => void>();

  const oidc: OidcSessionClient = {
    getUser: vi.fn(() => Promise.resolve(user)),
    signinRedirect: vi.fn(() => Promise.resolve()),
    signinRedirectCallback: vi.fn(() => {
      if (!user) return Promise.reject(new Error('No callback user'));
      return Promise.resolve(user);
    }),
    signinSilent: vi.fn(() => Promise.resolve(user)),
    signoutRedirect: vi.fn(() => {
      user = null;
      return Promise.resolve();
    }),
    removeUser: vi.fn(() => {
      user = null;
      return Promise.resolve();
    }),
    onUserLoaded: (l) => {
      loadedListeners.add(l);
      return () => loadedListeners.delete(l);
    },
    onUserUnloaded: (l) => {
      unloadedListeners.add(l);
      return () => unloadedListeners.delete(l);
    },
    onSilentRenewError: (l) => {
      renewErrorListeners.add(l);
      return () => renewErrorListeners.delete(l);
    },
  };

  return {
    oidc,
    setUser: (next: OidcSessionUser | null) => {
      user = next;
    },
    emitLoaded: (next: OidcSessionUser) => {
      user = next;
      for (const l of loadedListeners) l(next);
    },
  };
}

describe('createAuthStore (S4-13)', () => {
  it('enters unauthenticated when no OIDC session exists', async () => {
    const { clock } = createManualClock();
    const { oidc } = createFakeOidc(null);
    const getMe = vi.fn(() => Promise.resolve(baseMe));

    const store = createAuthStore({ oidc, identityClient: { getMe }, clock });
    await store.start();

    expect(store.getState().status).toBe('unauthenticated');
    expect(store.getAccessToken()).toBeUndefined();
    expect(getMe).not.toHaveBeenCalled();
    store.stop();
  });

  it('loads /v1/me and polls every 5 s so capability changes apply without reload (AC 3, NFR-104)', async () => {
    const { clock, advance } = createManualClock();
    const { oidc } = createFakeOidc({ accessToken: 'tok-1', expired: false });

    const casualMe: Me = {
      ...baseMe,
      capabilities: [],
      capabilitiesVersion: 'v1',
    };
    const operatorMe: Me = {
      ...baseMe,
      capabilities: [{ capability: 'c2.view', scope: 'all' }],
      capabilitiesVersion: 'v2',
    };
    const getMe = vi.fn().mockResolvedValueOnce(casualMe).mockResolvedValueOnce(operatorMe);

    const store = createAuthStore({ oidc, identityClient: { getMe }, clock, pollIntervalMs: 5000 });
    await store.start();

    expect(store.getState().status).toBe('authenticated');
    expect(store.getState().me?.capabilitiesVersion).toBe('v1');

    await advance(5000);
    expect(getMe).toHaveBeenCalledTimes(2);
    expect(store.getState().me?.capabilitiesVersion).toBe('v2');
    expect(store.getState().me?.capabilities).toEqual([{ capability: 'c2.view', scope: 'all' }]);
    store.stop();
  });

  it('clears token, ends session, and calls OIDC end-session on logout (FR-103 AC 1, AC 4)', async () => {
    const { clock } = createManualClock();
    const { oidc } = createFakeOidc({ accessToken: 'tok-active', expired: false });
    const getMe = vi.fn(() => Promise.resolve(baseMe));
    const onSessionEnded = vi.fn();

    const store = createAuthStore({
      oidc,
      identityClient: { getMe },
      clock,
      onSessionEnded,
    });
    await store.start();
    expect(store.getAccessToken()).toBe('tok-active');

    await store.logout();
    expect(store.getState().status).toBe('unauthenticated');
    expect(store.getAccessToken()).toBeUndefined();
    expect(store.getState().me).toBeNull();
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(oidc.signoutRedirect).toHaveBeenCalledTimes(1);
    store.stop();
  });

  it('transitions to revoked on session.revoked and clears local tokens (FR-113 AC 2)', async () => {
    const { clock } = createManualClock();
    const { oidc } = createFakeOidc({ accessToken: 'tok-1', expired: false });
    const getMe = vi.fn(() => Promise.resolve(baseMe));
    const onSessionEnded = vi.fn();

    const store = createAuthStore({ oidc, identityClient: { getMe }, clock, onSessionEnded });
    await store.start();

    await store.handleSessionRevoked('session.revoked');
    expect(store.getState().status).toBe('revoked');
    expect(store.getState().revokedReason).toBe('session.revoked');
    expect(store.getAccessToken()).toBeUndefined();
    expect(oidc.removeUser).toHaveBeenCalledTimes(1);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    store.stop();
  });

  it('revokes session when /v1/me returns 401 or 403', async () => {
    const { clock, advance } = createManualClock();
    const { oidc } = createFakeOidc({ accessToken: 'tok-1', expired: false });
    const getMe = vi.fn().mockResolvedValueOnce(baseMe).mockRejectedValueOnce(new ApiError(401));

    const store = createAuthStore({ oidc, identityClient: { getMe }, clock, pollIntervalMs: 5000 });
    await store.start();
    await advance(5000);

    expect(store.getState().status).toBe('revoked');
    expect(store.getState().revokedReason).toBe('session.revoked');
    store.stop();
  });

  it('expires session after idle timeout unless activity resets the timer (NFR-603 AC 1)', async () => {
    const { clock, advance } = createManualClock();
    const { oidc } = createFakeOidc({ accessToken: 'tok-1', expired: false });
    const getMe = vi.fn(() => Promise.resolve(baseMe));

    const store = createAuthStore({
      oidc,
      identityClient: { getMe },
      clock,
      pollIntervalMs: 60_000,
      idleTimeoutMs: 10_000,
    });
    await store.start();

    await advance(6000);
    store.recordActivity();
    await advance(6000);
    expect(store.getState().status).toBe('authenticated');

    await advance(5000);
    expect(store.getState().status).toBe('revoked');
    expect(store.getState().revokedReason).toBe('idle-timeout');
    store.stop();
  });

  it('completes PKCE callback and returns saved route', async () => {
    const { clock } = createManualClock();
    const { oidc } = createFakeOidc({
      accessToken: 'tok-cb',
      expired: false,
      returnTo: '/incidents/inc-1',
    });
    const getMe = vi.fn(() => Promise.resolve(baseMe));

    const store = createAuthStore({ oidc, identityClient: { getMe }, clock });
    const returnTo = await store.handleCallback();

    expect(returnTo).toBe('/incidents/inc-1');
    expect(store.getState().status).toBe('authenticated');
    expect(store.getAccessToken()).toBe('tok-cb');
    store.stop();
  });
});
