import { ApiError, createIdentityClient, type FetchLike } from '@sar/api-client';
import type { SessionUser } from '../types';
import type { SessionEvent, SessionOutcome, SessionProvider } from './session-provider';

/** The tokens of a signed-in user, as the OIDC client keeps them. */
export interface OidcTokens {
  readonly accessToken: string;
  readonly expired: boolean;
}

/**
 * The OIDC client the provider drives (`platform/oidc-client.ts` wraps `oidc-client-ts`; tests use a fake). Only that
 * adapter touches the browser: the address bar, `localStorage`, and the redirects.
 */
export interface OidcSessionClient {
  getUser(): Promise<OidcTokens | null>;
  /** True when the page was opened by the identity provider's redirect back (`?code&state`). */
  isRedirectCallback(): boolean;
  /** Completes the redirect back and removes `code` and `state` from the address bar. */
  signinRedirectCallback(): Promise<OidcTokens>;
  /** Goes to the sign-in page, or with `register` to the account registration page (`prompt=create`). */
  signinRedirect(options: { readonly register: boolean }): Promise<void>;
  /** Renews the tokens with the refresh token; null or a throw when the identity provider refuses. */
  signinSilent(): Promise<OidcTokens | null>;
  /** Ends the Keycloak session too (navigates away and back); throws when it cannot (offline). */
  signoutRedirect(): Promise<void>;
  removeUser(): Promise<void>;
  /** `refused`: the identity provider rejected the refresh (session revoked, user blocked); `network`: no answer. */
  onSilentRenewError(listener: (kind: 'refused' | 'network') => void): () => void;
  /** The last `/v1/me` answer, kept so a reload works without the network (ADR-0026 rule 6). */
  readonly profile: { get(): SessionUser | null; set(user: SessionUser | null): void };
}

export interface OidcSessionProviderOptions {
  readonly client: OidcSessionClient;
  /** Base URL of the edge gateway (`GET /v1/me`). */
  readonly apiBaseUrl: string;
  /** Tests pass a fake; default `fetch`. */
  readonly fetch?: FetchLike;
}

/** `/v1/me` failed: the reason code the core shows. */
function reasonOf(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'auth.unauthenticated';
    if (error.status === 403)
      return error.reasonCode === 'auth.user-blocked'
        ? 'auth.user-blocked'
        : 'auth.capability-missing';
    if (error.status >= 500) return 'server.unavailable';
    return 'unknown';
  }
  return 'network.unavailable';
}

/**
 * Sign-in with Keycloak (S8-06, ADR-0007): Authorization Code + PKCE through `OidcSessionClient`, then
 * `GET /v1/me` through the generated `@sar/api-client` for the display name and the capabilities (ADR-0013;
 * capability scopes are the server's to enforce, OQ-099). Offline after a reload, the last `/v1/me` answer is used
 * and refreshed in the background.
 */
export class OidcSessionProvider implements SessionProvider {
  private readonly listeners = new Set<(event: SessionEvent) => void>();
  private readonly identity;
  private readonly client: OidcSessionClient;

  constructor(options: OidcSessionProviderOptions) {
    this.client = options.client;
    this.identity = createIdentityClient({
      baseUrl: options.apiBaseUrl,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      getAccessToken: async () => (await this.getAccessToken()) ?? undefined,
    });
    this.client.onSilentRenewError((kind) => {
      // Offline the refresh fails too; only a refusal ends the session (a later 401 renews again).
      if (kind === 'refused') this.emit({ type: 'ended', reasonCode: 'session.revoked' });
    });
  }

  async restore(): Promise<SessionOutcome> {
    if (this.client.isRedirectCallback()) {
      try {
        await this.client.signinRedirectCallback();
      } catch {
        return { kind: 'failed', reasonCode: 'auth.unauthenticated' };
      }
      return this.loadMe();
    }
    let tokens = await this.client.getUser().catch(() => null);
    if (!tokens) return { kind: 'none' };
    const cached = this.client.profile.get();
    if (tokens.expired) {
      tokens = await this.client.signinSilent().catch(() => null);
      if (!tokens) {
        return cached
          ? { kind: 'expired', reasonCode: 'auth.unauthenticated', user: cached }
          : { kind: 'none' };
      }
    }
    if (!cached) return this.loadMe();
    void this.refreshMe();
    return { kind: 'signed-in', user: cached };
  }

  async signIn(options: { readonly register: boolean }): Promise<SessionOutcome> {
    try {
      await this.client.signinRedirect(options);
      return { kind: 'redirected' };
    } catch {
      return { kind: 'failed', reasonCode: 'network.unavailable' };
    }
  }

  async signOut(): Promise<void> {
    this.client.profile.set(null);
    try {
      await this.client.signoutRedirect();
    } catch {
      await this.client.removeUser().catch(() => undefined);
    }
  }

  async getAccessToken(): Promise<string | null> {
    const tokens = await this.client.getUser().catch(() => null);
    return tokens && !tokens.expired ? tokens.accessToken : null;
  }

  async renew(): Promise<boolean> {
    const tokens = await this.client.signinSilent().catch(() => null);
    return tokens !== null && !tokens.expired;
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: SessionEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  private async fetchUser(): Promise<SessionUser> {
    const me = await this.identity.getMe();
    if (me.user.status !== 'active') throw new BlockedUser();
    return {
      userId: me.user.userId,
      displayName: me.user.displayName,
      capabilities: [...new Set(me.capabilities.map((grant) => grant.capability))],
    };
  }

  private async loadMe(): Promise<SessionOutcome> {
    try {
      const user = await this.fetchUser();
      this.client.profile.set(user);
      return { kind: 'signed-in', user };
    } catch (error) {
      const reasonCode = error instanceof BlockedUser ? 'auth.user-blocked' : reasonOf(error);
      if (reasonCode === 'auth.user-blocked' || reasonCode === 'auth.unauthenticated') {
        this.client.profile.set(null);
        await this.client.removeUser().catch(() => undefined);
      }
      return { kind: 'failed', reasonCode };
    }
  }

  private async refreshMe(): Promise<void> {
    try {
      const user = await this.fetchUser();
      this.client.profile.set(user);
      this.emit({ type: 'user', user });
    } catch (error) {
      const reasonCode = error instanceof BlockedUser ? 'auth.user-blocked' : reasonOf(error);
      // Offline or the server is down: the kept answer stays. Blocked or not signed in any more: the session ends.
      if (reasonCode === 'auth.user-blocked' || reasonCode === 'auth.unauthenticated')
        this.emit({ type: 'ended', reasonCode });
    }
  }
}

class BlockedUser extends Error {}
