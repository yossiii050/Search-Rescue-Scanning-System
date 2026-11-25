import { Outlet } from 'react-router';
import { ExerciseBanner } from './exercise-banner';
import { useIncidentMode } from './incident-mode';

/** Layout of every screen that belongs to an incident: the EXERCISE banner of an exercise incident (FR-217). */
export function IncidentLayout() {
  const mode = useIncidentMode();
  return (
    <>
      {mode === 'exercise' ? <ExerciseBanner /> : null}
      <Outlet />
    </>
  );
}
