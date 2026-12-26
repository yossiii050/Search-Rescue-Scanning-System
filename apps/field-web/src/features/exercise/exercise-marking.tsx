import { useTranslation } from 'react-i18next';
import { useIncidents, useParticipation, useSession } from '../../core/react';
import { ExerciseTag } from '../../ui';

/**
 * FR-217 AC 2: the tag of the incident the phone is working on, or nothing. The incident is the
 * one selected for joining, requested, joined or just left. Its mode comes from the participation
 * view or summary, else from the incident list; an unknown mode is never guessed.
 */
export function ExerciseMarking() {
  const { t } = useTranslation();
  const session = useSession();
  const participation = useParticipation();
  const incidents = useIncidents();

  // An expired or restoring session still shows the incident (and its takeovers), so only a
  // signed-out phone carries no marking.
  if (session.status === 'signed-out') return null;

  // The list keeps its last items while it reloads or after a failed reload.
  const listed = (incidentId: string | null) =>
    incidents.items.find((item) => item.incidentId === incidentId)?.mode;

  let mode: string | undefined;
  switch (participation.phase) {
    case 'browsing':
      mode = listed(participation.selectedIncidentId);
      break;
    case 'requesting':
      mode = listed(participation.incidentId);
      break;
    case 'participating':
      mode = participation.view.incident.mode ?? listed(participation.view.incident.incidentId);
      break;
    case 'checked-out':
      mode = participation.summary.incidentMode ?? listed(participation.summary.incidentId);
      break;
  }

  return mode === 'exercise' ? <ExerciseTag>{t('field-ui:exercise.banner')}</ExerciseTag> : null;
}
