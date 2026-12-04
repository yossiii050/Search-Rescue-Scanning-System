import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { RoleBadge } from '../../../shared/ui';
import { selectParticipant, selectTeams, useIncidentSelector } from '../../incident-state';
import { roleBadges } from '../../map-layers';
import styles from './role-badges.module.css';

/**
 * All role badges of a participant (medic, armed, Team Leader; design §4.3), from the same model as the
 * map. A role the user may not see (FR-1003) is not in the data and has no badge; an unknown code has none.
 */
export function ParticipantRoleBadges({
  participationId,
  focusable = false,
}: {
  participationId: string;
  focusable?: boolean;
}) {
  const { t } = useTranslation();
  const select = useMemo(() => selectParticipant(participationId), [participationId]);
  const participant = useIncidentSelector(select);
  const teams = useIncidentSelector(selectTeams);
  const isTeamLeader = Object.values(teams).some(
    (team) => team.leaderParticipationId === participationId,
  );
  const roles = roleBadges({
    qualifications: participant?.summary?.qualifications,
    isTeamLeader,
    isIncidentCommander:
      participant?.summary?.appointments?.includes('incident-commander') === true,
  });
  if (roles.length === 0) return null;
  return (
    <span className={styles.roles}>
      {roles.map((role) => (
        <RoleBadge key={role} role={role} label={t(`panels:roles.${role}`)} focusable={focusable} />
      ))}
    </span>
  );
}
