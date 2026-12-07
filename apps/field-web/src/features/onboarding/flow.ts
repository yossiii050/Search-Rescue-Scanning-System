import type { ParticipationSnapshot, SessionSnapshot } from '../../core';

/** Participation states shown on the Field screen; everything else participating waits or is handled elsewhere. */
const FIELD_STATES = new Set(['joined', 'scanning', 'paused']);

/**
 * The canonical route of the current session and participation state (field-web-direction §3).
 * Each onboarding screen redirects here when its own precondition no longer holds.
 */
export function flowPath(session: SessionSnapshot, participation: ParticipationSnapshot): string {
  if (session.status !== 'signed-in') return '/sign-in';
  switch (participation.phase) {
    case 'browsing':
      return '/incidents';
    case 'requesting':
      return '/waiting';
    case 'participating': {
      if (participation.disconnect) return '/disconnected';
      return FIELD_STATES.has(participation.view.participation.state) ? '/field' : '/waiting';
    }
    case 'checked-out':
      return '/checked-out';
  }
}
