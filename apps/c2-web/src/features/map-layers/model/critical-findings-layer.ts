import type { Alert } from '@sar/contracts';
import type { CriticalFindingMarker, CriticalFindingsLayerDescriptor } from './layer-descriptors';

/**
 * Builds the engine-neutral descriptor for open `critical-finding` alerts that have a position
 * (FR-810, ui-direction.md §3.9). Returns `undefined` when there are none to draw.
 */
export function criticalFindingsLayerOf(
  openFindings: readonly Alert[],
): CriticalFindingsLayerDescriptor | undefined {
  const markers: CriticalFindingMarker[] = [];
  for (const alert of openFindings) {
    if (!alert.position) continue;
    markers.push({
      alertId: alert.alertId,
      position: [alert.position.lon, alert.position.lat],
      shape: 'diamond',
      colorToken: '--alert-critical',
    });
  }
  if (markers.length === 0) return undefined;
  return { kind: 'critical-findings', id: 'critical-findings', markers };
}
