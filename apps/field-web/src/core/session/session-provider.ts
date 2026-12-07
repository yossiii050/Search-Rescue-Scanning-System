import type { SessionUser } from '../types';

/** What a sign-in or the start of the app ends with. */
export type SessionOutcome =
  | { readonly kind: 'signed-in'; readonly user: SessionUser }
  /** The page goes to the identity provider (sign-in or registration page) and comes back to `restore()`. */
  | { readonly kind: 'redirected' }
  /** A session from before whose token cannot be renewed: the core shows `expired` with the last user. */
  | { readonly kind: 'expired'; readonly reasonCode: string; readonly user: SessionUser }
  | { readonly kind: 'failed'; readonly reasonCode: string }
  | { readonly kind: 'none' };

export type SessionEvent =
  /** `/v1/me` answered again (capabilities or the display name changed). */
  | { readonly type: 'user'; readonly user: SessionUser }
  /** The session ended without a sign-out (refresh refused, signed out elsewhere): `session.revoked`. */
  | { readonly type: 'ended'; readonly reasonCode: string };

/**
 * The sign-in behind the `session` store and `signIn()` / `signOut()` (S8-06). `FixtureSessionProvider` signs in
 * the fixture user (loopback, milestone M1); `OidcSessionProvider` signs in with Keycloak (Authorization Code +
 * PKCE) and reads the user and the capabilities from `GET /v1/me` (ADR-0007, ADR-0013).
 */
export interface SessionProvider {
  /** At start: the session kept from before a reload, or the return from the identity provider. */
  restore?(): Promise<SessionOutcome>;
  signIn(options: { readonly register: boolean }): Promise<SessionOutcome>;
  signOut(): Promise<void>;
  /** The bearer token for server calls (the HTTP gateway of S8-12); null without a live session. */
  getAccessToken(): Promise<string | null>;
  /** After a `401`: renews the token once; true when the session goes on. Missing: a `401` ends the session. */
  renew?(): Promise<boolean>;
  subscribe(listener: (event: SessionEvent) => void): () => void;
}

/** The fixture user signs in at once, with or without `register` (loopback, milestone M1, tests). */
export class FixtureSessionProvider implements SessionProvider {
  constructor(private readonly user: SessionUser | undefined) {}

  signIn(): Promise<SessionOutcome> {
    return Promise.resolve(
      this.user
        ? { kind: 'signed-in', user: this.user }
        : { kind: 'failed', reasonCode: 'command.not-allowed' },
    );
  }

  signOut(): Promise<void> {
    return Promise.resolve();
  }

  getAccessToken(): Promise<string | null> {
    return Promise.resolve(null);
  }

  subscribe(): () => void {
    return () => undefined;
  }
}
