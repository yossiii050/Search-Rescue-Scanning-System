import { UserManager, WebStorageStateStore, type User as OidcUser } from 'oidc-client-ts';

export interface OidcSessionUser {
  accessToken: string;
  expired: boolean;
  returnTo?: string;
}

/**
 * Injectable OIDC PKCE session client abstraction so tests never require a live Keycloak server.
 * Only this file imports `oidc-client-ts` (enforced by `.dependency-cruiser.cjs`, S4-13 AC 6).
 */
export interface OidcSessionClient {
  getUser(): Promise<OidcSessionUser | null>;
  signinRedirect(returnTo?: string): Promise<void>;
  signinRedirectCallback(): Promise<OidcSessionUser>;
  signinSilent(): Promise<OidcSessionUser | null>;
  signoutRedirect(): Promise<void>;
  removeUser(): Promise<void>;
  onUserLoaded(listener: (user: OidcSessionUser) => void): () => void;
  onUserUnloaded(listener: () => void): () => void;
  onSilentRenewError(listener: (error: Error) => void): () => void;
}

export interface OidcClientOptions {
  authority: string;
  clientId: string;
  redirectUri: string;
  postLogoutRedirectUri: string;
}

function toSessionUser(user: OidcUser | null): OidcSessionUser | null {
  if (!user || !user.access_token) return null;
  const state = user.state as { returnTo?: unknown } | undefined;
  return {
    accessToken: user.access_token,
    expired: Boolean(user.expired),
    ...(typeof state?.returnTo === 'string' ? { returnTo: state.returnTo } : {}),
  };
}

/**
 * Creates a Keycloak OIDC Authorization Code + PKCE S256 client (`oidc-client-ts`).
 * Tokens are stored in `sessionStorage` (cleared when the tab closes); `loadUserInfo` is disabled
 * because access tokens carry only `sub` (ADR-0007 rule 6) and profile/capabilities come from `/v1/me`.
 */
export function createOidcSessionClient(options: OidcClientOptions): OidcSessionClient {
  const manager = new UserManager({
    authority: options.authority,
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    post_logout_redirect_uri: options.postLogoutRedirectUri,
    response_type: 'code',
    scope: 'openid',
    automaticSilentRenew: true,
    loadUserInfo: false,
    userStore: new WebStorageStateStore({ store: globalThis.sessionStorage }),
  });

  return {
    async getUser() {
      return toSessionUser(await manager.getUser());
    },
    async signinRedirect(returnTo?: string) {
      await manager.signinRedirect(returnTo ? { state: { returnTo } } : undefined);
    },
    async signinRedirectCallback() {
      const user = await manager.signinRedirectCallback();
      const mapped = toSessionUser(user);
      if (!mapped) throw new Error('OIDC callback returned no access token');
      return mapped;
    },
    async signinSilent() {
      return toSessionUser(await manager.signinSilent());
    },
    async signoutRedirect() {
      await manager.signoutRedirect();
    },
    async removeUser() {
      await manager.removeUser();
    },
    onUserLoaded(listener) {
      const handler = (user: OidcUser) => {
        const mapped = toSessionUser(user);
        if (mapped) listener(mapped);
      };
      manager.events.addUserLoaded(handler);
      return () => manager.events.removeUserLoaded(handler);
    },
    onUserUnloaded(listener) {
      manager.events.addUserUnloaded(listener);
      return () => manager.events.removeUserUnloaded(listener);
    },
    onSilentRenewError(listener) {
      manager.events.addSilentRenewError(listener);
      return () => manager.events.removeSilentRenewError(listener);
    },
  };
}
