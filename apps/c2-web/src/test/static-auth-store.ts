import type { Me } from '@sar/contracts';
import { createDisabledAuthStore } from '../features/auth';

export type CapabilityGrantInput =
  | string
  | { readonly capability: string; readonly scope: 'all' | 'exercise-only' };

/**
 * Creates an authenticated AuthStore with fixed capabilities for component tests.
 */
export function createStaticAuthStore(
  capabilities: readonly CapabilityGrantInput[],
  displayName = 'Commander Dana',
) {
  const me: Me = {
    user: {
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      displayName,
      phone: '+972500000001',
      status: 'active',
      globalRoles: ['incident-commander'],
      qualifications: [],
      trustLevel: 'trained',
      version: 1,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
    capabilities: capabilities.map((entry) =>
      typeof entry === 'string' ? { capability: entry, scope: 'all' } : entry,
    ),
    capabilitiesVersion: '1',
  };
  const store = createDisabledAuthStore();
  store.setState({ status: 'authenticated', accessToken: 'tok', me });
  return store;
}
