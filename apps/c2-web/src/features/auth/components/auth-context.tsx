import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { createDisabledAuthStore, type AuthState, type AuthStore } from '../model/auth-store';
import { hasCapability, type IncidentScopeMode } from '../model/capabilities';

const defaultAuthStore = createDisabledAuthStore();
const AuthContext = createContext<AuthStore>(defaultAuthStore);

export interface AuthProviderProps {
  authStore: AuthStore;
  children: ReactNode;
}

export function AuthProvider({ authStore, children }: AuthProviderProps) {
  return <AuthContext.Provider value={authStore}>{children}</AuthContext.Provider>;
}

export function useAuthStore(): AuthStore {
  return useContext(AuthContext);
}

export function useAuthSelector<T>(selector: (state: AuthState) => T): T {
  const store = useAuthStore();
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}

/**
 * Returns true when the current user holds `capability` (or when auth is disabled in local
 * mock/dev mode). Never checks role names (ADR-0013).
 */
export function useHasCapability(capability: string, incidentMode?: IncidentScopeMode): boolean {
  const status = useAuthSelector((s) => s.status);
  const me = useAuthSelector((s) => s.me);
  if (status === 'disabled') return true;
  if (status !== 'authenticated') return false;
  return hasCapability(me, capability, incidentMode);
}
