import type { Me } from '@sar/contracts';

export type IncidentScopeMode = 'real' | 'exercise';

/**
 * Checks whether the current user holds `capability` (ADR-0013: always check capabilities, never
 * role names). Grants with `scope === 'exercise-only'` apply only when `incidentMode === 'exercise'`.
 */
export function hasCapability(
  me: Me | null | undefined,
  capability: string,
  incidentMode?: IncidentScopeMode,
): boolean {
  if (!me || me.user.status !== 'active') return false;
  for (const grant of me.capabilities) {
    if (grant.capability !== capability) continue;
    if (grant.scope === 'all') return true;
    if (grant.scope === 'exercise-only' && incidentMode === 'exercise') return true;
  }
  return false;
}

/**
 * Whether the user holds C2 access (FR-119 AC 2: a Casual user without `c2.view` sees only the
 * "no C2 access" screen).
 */
export function hasC2Access(me: Me | null | undefined): boolean {
  return hasCapability(me, 'c2.view');
}
