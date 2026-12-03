export type AlertPickTarget =
  | { readonly kind: 'finding'; readonly alertId: string }
  | { readonly kind: 'distress'; readonly participationId: string };

/**
 * The participant a click on the map selects: the id of the marker under the pointer, or `undefined`
 * (clear the selection) when the click hit anything else, such as bare map.
 */
export function pickedParticipantId(info: {
  layer?: { id: string } | null;
  object?: unknown;
}): string | undefined {
  if (info.layer?.id !== 'participants-markers') return undefined;
  const marker = (info.object as { marker?: { id?: unknown } } | undefined)?.marker;
  return typeof marker?.id === 'string' ? marker.id : undefined;
}

/**
 * The alert marker a click on the map hit: either a Critical finding diamond or an In distress
 * participant ring (S7-24, ui-direction.md §3.9).
 */
export function pickedAlertTarget(info: {
  layer?: { id: string } | null;
  object?: unknown;
}): AlertPickTarget | undefined {
  if (info.layer?.id === 'critical-findings-markers') {
    const marker = (info.object as { marker?: { alertId?: unknown } } | undefined)?.marker;
    if (typeof marker?.alertId === 'string') {
      return { kind: 'finding', alertId: marker.alertId };
    }
  }
  if (info.layer?.id === 'participants-distress') {
    const marker = (info.object as { marker?: { id?: unknown } } | undefined)?.marker;
    if (typeof marker?.id === 'string') {
      return { kind: 'distress', participationId: marker.id };
    }
  }
  return undefined;
}
