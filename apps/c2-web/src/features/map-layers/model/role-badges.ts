/** The roles that get a badge (design §4.3), most senior first: the order of the list and of the map. */
export type RoleCode = 'commander' | 'leader' | 'medic' | 'armed';

const ROLE_ORDER: readonly RoleCode[] = ['commander', 'leader', 'medic', 'armed'];

/** Design token of each role's color (the same on the map and in the DOM). */
export const ROLE_COLOR_TOKEN: Readonly<Record<RoleCode, string>> = {
  commander: '--role-command',
  leader: '--role-command',
  medic: '--role-medic',
  armed: '--role-armed',
};

/** Qualification codes (open catalog) that give a badge. Any other code gives none. */
const QUALIFICATION_ROLES: Readonly<Record<string, RoleCode>> = {
  medical: 'medic',
  'firearm-licence': 'armed',
};

/** Whether a qualification code is shown as a role badge (its own key only, never an inherited one). */
export function hasRoleBadge(code: string): boolean {
  return Object.hasOwn(QUALIFICATION_ROLES, code);
}

export interface RoleInput {
  /** Qualification codes of the participant; unknown ones are ignored, a hidden one is not in the data (FR-1003). */
  qualifications?: readonly string[] | undefined;
  /** The participant is the `leaderParticipationId` of a team in the incident state. */
  isTeamLeader?: boolean | undefined;
  /**
   * The participant commands the incident. Prepared, not used: the live contract does not link a
   * participant to the commander (OQ-042), so callers do not pass it yet.
   */
  isIncidentCommander?: boolean | undefined;
}

/** The role badges of a participant, without duplicates, in `ROLE_ORDER`. */
export function roleBadges({
  qualifications,
  isTeamLeader,
  isIncidentCommander,
}: RoleInput): readonly RoleCode[] {
  const roles = new Set<RoleCode>();
  if (isIncidentCommander) roles.add('commander');
  if (isTeamLeader) roles.add('leader');
  for (const code of qualifications ?? []) {
    if (hasRoleBadge(code)) roles.add(QUALIFICATION_ROLES[code] as RoleCode);
  }
  return ROLE_ORDER.filter((role) => roles.has(role));
}

/** What fits next to a marker on the map. */
export const MAP_BADGE_LIMIT = 2;

export interface MapBadges {
  /** At most `MAP_BADGE_LIMIT` roles, in order. */
  readonly shown: readonly RoleCode[];
  /** How many more there are: drawn as a small "+". */
  readonly more: number;
}

export function mapBadges(roles: readonly RoleCode[], limit = MAP_BADGE_LIMIT): MapBadges {
  return { shown: roles.slice(0, limit), more: Math.max(0, roles.length - limit) };
}
