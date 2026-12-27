import type { ParticipationView } from './types';

/** The states in which a participant may see who the search is for (FR-1002, FR-1010). */
const MAY_SEE = ['joined', 'scanning', 'paused', 'awaiting-team'];

/** False once the data must leave the phone: removal, release, closure, check-out, block, or no approval yet. */
export function mayHoldSubjects(view: ParticipationView): boolean {
  return view.fieldDataAvailable && MAY_SEE.includes(view.participation.state);
}
