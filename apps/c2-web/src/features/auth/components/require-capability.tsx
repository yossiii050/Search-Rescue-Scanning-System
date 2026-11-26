import type { ReactNode } from 'react';
import type { IncidentScopeMode } from '../model/capabilities';
import { useHasCapability } from './auth-context';
import styles from './auth-screens.module.css';

export interface RequireCapabilityProps {
  /** Required capability code, e.g. `c2.view`, `users.roles.manage` (ADR-0013). */
  capability: string;
  /** Optional incident mode for `exercise-only` scoped capabilities. */
  incidentMode?: IncidentScopeMode;
  /**
   * When `'hide'` (default), renders `fallback` (default `null`) if the user lacks the capability.
   * When `'disable'`, renders children inside a disabled fieldset so controls cannot be activated.
   */
  mode?: 'hide' | 'disable';
  fallback?: ReactNode;
  children: ReactNode;
}

/**
 * Gates C2 UI actions by effective capability (FR-105 AC 4, S4-13 AC 3). Re-renders automatically
 * when `/v1/me` polling updates capabilities without requiring a page reload.
 */
export function RequireCapability({
  capability,
  incidentMode,
  mode = 'hide',
  fallback = null,
  children,
}: RequireCapabilityProps) {
  const allowed = useHasCapability(capability, incidentMode);
  if (allowed) return <>{children}</>;
  if (mode === 'disable') {
    return (
      <fieldset disabled className={styles.disabledGroup}>
        {children}
      </fieldset>
    );
  }
  return <>{fallback}</>;
}
