import { ErrorResponse, UserManager, WebStorageStateStore, type User } from 'oidc-client-ts';
import type { OidcSessionClient, OidcTokens } from '../session/oidc-session-provider';
import type { SessionUser } from '../types';

export interface OidcClientOptions {
  /** Keycloak realm URL, for example `http://localhost:5000/auth/realms/sar`. */
  readonly authority: string;
  /** The public client `field-web` (deploy/keycloak/realm-sar.json). */
  readonly clientId: string;
}

const PROFILE_KEY = 'sar.field.me';

function toTokens(user: User | null): OidcTokens | null {
  if (!user?.access_token) return null;
  return { accessToken: user.access_token, expired: Boolean(user.expired) };
}

function readProfile(): SessionUser | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    const value = raw ? (JSON.parse(raw) as Partial<SessionUser>) : null;
    return value &&
      typeof value.userId === 'string' &&
      typeof value.displayName === 'string' &&
      Array.isArray(value.capabilities)
      ? { userId: value.userId, displayName: value.displayName, capabilities: value.capabilities }
      : null;
  } catch {
    return null;
  }
}

/**
 * `oidc-client-ts` for the field app (S8-06): Authorization Code + PKCE (S256) against Keycloak, scope `openid`, no
 * user info (the access token carries only `sub`, ADR-0007 rule 6; the profile comes from `/v1/me`), automatic
 * renewal with the refresh token. Tokens are kept in `localStorage` so a field shift survives a reload or an
 * evicted tab (OQ-098). The redirect URI is the app's root: the app needs no callback route, `restore()` sees
 * `?code&state` there and cleans the address bar. Only this file imports `oidc-client-ts`.
 */
export function createOidcSessionClient(options: OidcClientOptions): OidcSessionClient {
  const root = `${window.location.origin}/`;
  const manager = new UserManager({
    authority: options.authority,
    client_id: options.clientId,
    redirect_uri: root,
    post_logout_redirect_uri: root,
    response_type: 'code',
    scope: 'openid',
    automaticSilentRenew: true,
    loadUserInfo: false,
    userStore: new WebStorageStateStore({ store: window.localStorage }),
    stateStore: new WebStorageStateStore({ store: window.localStorage }),
  });

  return {
    async getUser() {
      return toTokens(await manager.getUser());
    },
    isRedirectCallback() {
      const params = new URLSearchParams(window.location.search);
      return params.has('state') && (params.has('code') || params.has('error'));
    },
    async signinRedirectCallback() {
      // Cleaned at once, before the app's router reads the address bar: the code is single use.
      const url = window.location.href;
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${window.location.hash}`,
      );
      const tokens = toTokens(await manager.signinRedirectCallback(url));
      if (!tokens) throw new Error('the sign-in returned no access token');
      return tokens;
    },
    async signinRedirect({ register }) {
      // Keycloak 26.1+ opens the registration page for `prompt=create`. `prompt=login` asks for the password
      // even when the identity provider's cookie survived a sign-out made without a network (FR-103 AC 1).
      await manager.signinRedirect({ prompt: register ? 'create' : 'login' });
    },
    async signinSilent() {
      return toTokens(await manager.signinSilent());
    },
    async signoutRedirect() {
      await manager.signoutRedirect();
    },
    async removeUser() {
      await manager.removeUser();
    },
    onSilentRenewError(listener) {
      const handler = (error: Error) =>
        listener(error instanceof ErrorResponse ? 'refused' : 'network');
      manager.events.addSilentRenewError(handler);
      return () => manager.events.removeSilentRenewError(handler);
    },
    profile: {
      get: readProfile,
      set(user) {
        try {
          if (user) localStorage.setItem(PROFILE_KEY, JSON.stringify(user));
          else localStorage.removeItem(PROFILE_KEY);
        } catch {
          // Storage full or blocked: the profile is fetched again next time.
        }
      },
    },
  };
}
