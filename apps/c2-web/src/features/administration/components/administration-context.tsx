import type { SarApiClient } from '@sar/api-client';
import { createContext, useContext, type ReactNode } from 'react';

type IdentityClient = SarApiClient['identity'];

const AdministrationContext = createContext<IdentityClient | undefined>(undefined);

export interface AdministrationProviderProps {
  identityClient: IdentityClient | undefined;
  children: ReactNode;
}

export function AdministrationProvider({ identityClient, children }: AdministrationProviderProps) {
  return (
    <AdministrationContext.Provider value={identityClient}>
      {children}
    </AdministrationContext.Provider>
  );
}

export function useIdentityClient(): IdentityClient | undefined {
  return useContext(AdministrationContext);
}
