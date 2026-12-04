import type { AlertsSummaryItem } from '@sar/contracts';

export interface OtherIncidentsAlertSummary {
  readonly items: readonly AlertsSummaryItem[];
  readonly totalUnacknowledgedCritical: number;
}

/**
 * Filters `GET /v1/c2/alerts/summary` items to incidents other than the currently viewed one
 * (FR-710 AC 1, ICD-002 §5.16).
 */
export function selectOtherIncidentsSummary(
  items: readonly AlertsSummaryItem[],
  currentIncidentId: string | undefined,
): OtherIncidentsAlertSummary {
  const other = items.filter(
    (item) => item.incidentId !== currentIncidentId && item.unacknowledgedCritical > 0,
  );
  const totalUnacknowledgedCritical = other.reduce(
    (sum, item) => sum + item.unacknowledgedCritical,
    0,
  );
  return { items: other, totalUnacknowledgedCritical };
}
