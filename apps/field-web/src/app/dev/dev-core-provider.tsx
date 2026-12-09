import { useMemo, type ReactNode } from 'react';
import { CoreProvider, useCore } from '../../core/react';
import { wrapCoreWithDevClockSkew } from './dev-clock-skew';

/**
 * Dev-only wrapper around the active core that injects simulated clock skew from the developer
 * panel into `stores.readiness` (S9-07b, OQ-180). Tree-shaken out of production builds.
 */
export function DevCoreProvider({ children }: { children: ReactNode }) {
  const baseCore = useCore();
  const core = useMemo(() => wrapCoreWithDevClockSkew(baseCore), [baseCore]);
  return <CoreProvider core={core}>{children}</CoreProvider>;
}
