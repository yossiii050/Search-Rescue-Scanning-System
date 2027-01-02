import type { Alert } from '@sar/contracts';
import { useEffect, useState } from 'react';
import { useHasCapability } from '../../auth';
import { useOperationsClient } from '../../commands';
import { selectIncident, useIncidentSelector } from '../../incident-state';

const NONE: ReadonlyMap<string, string> = new Map();

/**
 * Phone numbers for the Lost contact Warnings that say there is one (FR-511 AC 2). The number is not on the alert (NFR-702): it is read
 * from the accountability list, which only a holder of `accountability.view` gets (ICD-004 §1.11).
 */
export function useContactPhones(warnings: readonly Alert[]): ReadonlyMap<string, string> {
  const incident = useIncidentSelector(selectIncident);
  const operations = useOperationsClient();
  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const allowed = useHasCapability('accountability.view', scopeMode);

  // One read per set of alerts that need a number, so a new Lost contact fetches again.
  const needed = warnings
    .filter((alert) => alert.type === 'lost-contact' && alert.data?.['hasPhone'] === true)
    .map((alert) => alert.alertId)
    .sort()
    .join(',');
  const incidentId = incident?.incidentId;
  const [phones, setPhones] = useState<ReadonlyMap<string, string>>(NONE);

  useEffect(() => {
    if (!needed || !incidentId || !allowed || typeof operations?.getAccountability !== 'function') {
      return;
    }
    const controller = new AbortController();
    operations
      .getAccountability(incidentId, { signal: controller.signal })
      .then((list) => {
        if (controller.signal.aborted) return;
        setPhones(
          new Map(
            list.items.flatMap((item) =>
              item.phone ? [[item.participationId, item.phone] as const] : [],
            ),
          ),
        );
      })
      .catch(() => {
        // Without the number the alert still shows; the accountability list reports its own errors.
      });
    return () => controller.abort();
  }, [needed, incidentId, allowed, operations]);

  return needed && allowed ? phones : NONE;
}
