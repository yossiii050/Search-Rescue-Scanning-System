import { ApiError, type SarApiClient } from '@sar/api-client';
import type { Me } from '@sar/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CancelTimer, Clock } from '../../../shared/lib/clock';
import type { OidcSessionClient } from './oidc-client';

type AuthStatus = 'disabled' | 'loading' | 'unauthenticated' | 'authenticated' | 'revoked';
export type RevokedReason = 'session.revoked' | 'idle-timeout';

export interface AuthState {
  status: AuthStatus;
  accessToken: string | undefined;
  me: Me | null;
  revokedReason: RevokedReason | null;
  callbackError: boolean;
}

interface AuthStoreActions {
  start(): Promise<void>;
  stop(): void;
  login(returnTo?: string): Promise<void>;
  handleCallback(): Promise<string | null>;
  logout(): Promise<void>;
  refreshMe(): Promise<void>;
  recordActivity(): void;
  handleSessionRevoked(reason?: RevokedReason): Promise<void>;
  getAccessToken(): string | undefined;
}

export type AuthStore = StoreApi<AuthState> & AuthStoreActions;

export interface CreateAuthStoreOptions {
  oidc: OidcSessionClient;
  identityClient: Pick<SarApiClient['identity'], 'getMe'>;
  clock: Clock;
  /** Interval between `/v1/me` polls in ms (default 5000 ms, S4-13 AC 3, NFR-104). */
  pollIntervalMs?: number;
  /** Idle expiry timeout in ms (default 8 h, NFR-603 AC 1). */
  idleTimeoutMs?: number;
  /** Called whenever a session transitions to logged out or revoked (e.g. to stop live feeds). */
  onSessionEnded?: () => void;
}

const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_IDLE_TIMEOUT_MS = 8 * 60 * 60 * 1000;

/** Creates a disabled auth store used when running against local mock fixtures or dev tokens. */
export function createDisabledAuthStore(): AuthStore {
  const store = createStore<AuthState>(() => ({
    status: 'disabled',
    accessToken: undefined,
    me: null,
    revokedReason: null,
    callbackError: false,
  }));
  return Object.assign(store, {
    start: () => Promise.resolve(),
    stop: () => undefined,
    login: () => Promise.resolve(),
    handleCallback: () => Promise.resolve('/'),
    logout: () => Promise.resolve(),
    refreshMe: () => Promise.resolve(),
    recordActivity: () => undefined,
    handleSessionRevoked: () => Promise.resolve(),
    getAccessToken: () => undefined,
  });
}

/**
 * Auth and capability store (S4-13):
 * - Manages OIDC PKCE session tokens, silent refresh, logout (FR-103 AC 1), and idle expiry (NFR-603 AC 1).
 * - Polls `GET /v1/me` every 5 s so capability changes apply within 10 s without reload (NFR-104, AC 3).
 * - Handles `session.revoked` (from hub close or 401/403 from `/v1/me`) by clearing local tokens and
 *   transitioning to the general revoked notice screen (FR-113 AC 2).
 */
export function createAuthStore(options: CreateAuthStoreOptions): AuthStore {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;

  const store = createStore<AuthState>(() => ({
    status: 'loading',
    accessToken: undefined,
    me: null,
    revokedReason: null,
    callbackError: false,
  }));

  let running = false;
  let cancelPoll: CancelTimer | undefined;
  let cancelIdle: CancelTimer | undefined;
  let unsubOidc: (() => void)[] = [];
  let inFlightMe: Promise<void> | undefined;

  const stopTimers = () => {
    cancelPoll?.();
    cancelPoll = undefined;
    cancelIdle?.();
    cancelIdle = undefined;
  };

  const resetIdleTimer = () => {
    cancelIdle?.();
    cancelIdle = undefined;
    if (!running || store.getState().status !== 'authenticated') return;
    cancelIdle = options.clock.setTimeout(() => {
      void handleSessionRevoked('idle-timeout');
    }, idleTimeoutMs);
  };

  const schedulePoll = () => {
    cancelPoll?.();
    cancelPoll = undefined;
    if (!running || store.getState().status !== 'authenticated') return;
    cancelPoll = options.clock.setTimeout(() => {
      void refreshMe().finally(() => {
        if (running && store.getState().status === 'authenticated') {
          schedulePoll();
        }
      });
    }, pollIntervalMs);
  };

  const refreshMe = async (): Promise<void> => {
    if (store.getState().status !== 'authenticated') return;
    if (inFlightMe) return inFlightMe;

    inFlightMe = (async () => {
      try {
        const nextMe = await options.identityClient.getMe();
        if (store.getState().status !== 'authenticated') return;
        if (nextMe.user.status === 'blocked') {
          await handleSessionRevoked('session.revoked');
          return;
        }
        const prev = store.getState().me;
        if (
          !prev ||
          prev.capabilitiesVersion !== nextMe.capabilitiesVersion ||
          prev.user.version !== nextMe.user.version ||
          prev.user.status !== nextMe.user.status
        ) {
          store.setState({ me: nextMe });
        }
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          await handleSessionRevoked('session.revoked');
        }
      } finally {
        inFlightMe = undefined;
      }
    })();

    return inFlightMe;
  };

  const handleSessionRevoked = async (reason: RevokedReason = 'session.revoked'): Promise<void> => {
    stopTimers();
    store.setState({
      status: 'revoked',
      accessToken: undefined,
      me: null,
      revokedReason: reason,
      callbackError: false,
    });
    options.onSessionEnded?.();
    try {
      await options.oidc.removeUser();
    } catch {
      // local token cleanup best-effort
    }
  };

  const enterAuthenticated = async (accessToken: string): Promise<void> => {
    store.setState({
      status: 'authenticated',
      accessToken,
      revokedReason: null,
      callbackError: false,
    });
    await refreshMe();
    if (running && store.getState().status === 'authenticated') {
      resetIdleTimer();
      schedulePoll();
    }
  };

  const bindOidcEvents = () => {
    if (unsubOidc.length > 0) return;
    unsubOidc = [
      options.oidc.onUserLoaded((user) => {
        if (store.getState().status === 'authenticated') {
          store.setState({ accessToken: user.accessToken });
        }
      }),
      options.oidc.onUserUnloaded(() => {
        if (store.getState().status === 'authenticated') {
          void handleSessionRevoked('session.revoked');
        }
      }),
      options.oidc.onSilentRenewError(() => {
        if (store.getState().status === 'authenticated') {
          void handleSessionRevoked('session.revoked');
        }
      }),
    ];
  };

  const start = async (): Promise<void> => {
    running = true;
    bindOidcEvents();
    const user = await options.oidc.getUser();
    if (user && !user.expired) {
      await enterAuthenticated(user.accessToken);
      return;
    }
    if (user && user.expired) {
      try {
        const renewed = await options.oidc.signinSilent();
        if (renewed && !renewed.expired) {
          await enterAuthenticated(renewed.accessToken);
          return;
        }
      } catch {
        // fall through to unauthenticated
      }
    }
    store.setState({
      status: 'unauthenticated',
      accessToken: undefined,
      me: null,
      revokedReason: null,
      callbackError: false,
    });
  };

  const stop = (): void => {
    running = false;
    stopTimers();
    for (const unsub of unsubOidc) unsub();
    unsubOidc = [];
  };

  const login = async (returnTo?: string): Promise<void> => {
    store.setState({ callbackError: false });
    await options.oidc.signinRedirect(returnTo);
  };

  const handleCallback = async (): Promise<string | null> => {
    running = true;
    bindOidcEvents();
    try {
      const user = await options.oidc.signinRedirectCallback();
      await enterAuthenticated(user.accessToken);
      return user.returnTo ?? '/';
    } catch {
      store.setState({
        status: 'unauthenticated',
        accessToken: undefined,
        me: null,
        callbackError: true,
      });
      return null;
    }
  };

  const logout = async (): Promise<void> => {
    stopTimers();
    store.setState({
      status: 'unauthenticated',
      accessToken: undefined,
      me: null,
      revokedReason: null,
      callbackError: false,
    });
    options.onSessionEnded?.();
    await options.oidc.signoutRedirect();
  };

  const recordActivity = (): void => {
    if (store.getState().status === 'authenticated') {
      resetIdleTimer();
    }
  };

  const getAccessToken = (): string | undefined => store.getState().accessToken;

  return Object.assign(store, {
    start,
    stop,
    login,
    handleCallback,
    logout,
    refreshMe,
    recordActivity,
    handleSessionRevoked,
    getAccessToken,
  });
}
