import type { OperationsApiClient, SubjectVaultApiClient } from '@sar/api-client';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { systemClock, type Clock } from '../../../shared/lib/clock';

export interface CommandsContextValue {
  readonly operations: OperationsApiClient | undefined;
  readonly subjectVault: SubjectVaultApiClient | undefined;
  readonly clock: Clock;
}

const CommandsContext = createContext<CommandsContextValue>({
  operations: undefined,
  subjectVault: undefined,
  clock: systemClock,
});

export interface CommandsProviderProps {
  operations: OperationsApiClient | undefined;
  subjectVault?: SubjectVaultApiClient | undefined;
  clock?: Clock;
  children: ReactNode;
}

export function CommandsProvider({
  operations,
  subjectVault,
  clock = systemClock,
  children,
}: CommandsProviderProps) {
  const value = useMemo<CommandsContextValue>(
    () => ({ operations, subjectVault, clock }),
    [operations, subjectVault, clock],
  );
  return <CommandsContext.Provider value={value}>{children}</CommandsContext.Provider>;
}

export function useOperationsClient(): OperationsApiClient | undefined {
  return useContext(CommandsContext).operations;
}

export function useSubjectVaultClient(): SubjectVaultApiClient | undefined {
  return useContext(CommandsContext).subjectVault;
}

export function useCommandsClock(): Clock {
  return useContext(CommandsContext).clock;
}
