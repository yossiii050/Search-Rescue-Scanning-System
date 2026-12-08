import type { ParticipationSnapshot, PriorityEventView } from '../../core';

/**
 * FR-806 AC 2: critical actions exist from `awaiting-team` until check-out — also paused,
 * offline, and after a disconnect (the phase stays `participating` with `disconnect` set).
 */
export function criticalAllowed(participation: ParticipationSnapshot): boolean {
  if (participation.phase !== 'participating') return false;
  const state = participation.view.participation.state;
  return state !== 'pending-approval' && state !== 'rejected' && state !== 'checked-out';
}

/** Open critical events: sent, not resolved yet (a resolution also closes a false alarm). */
export function openEvents(events: readonly PriorityEventView[]): PriorityEventView[] {
  return events.filter(
    (event) =>
      (event.type === 'sos' ||
        event.type === 'subject-found' ||
        event.type === 'critical-finding') &&
      event.resolution === null,
  );
}

export function formatTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}
