import { useParams } from 'react-router';
import { IncidentLayoutContent } from './incident-layout-content';
import { IncidentSessionBoundary } from './incident-session';

/**
 * Layout of every screen that belongs to an incident. Wraps the route in `IncidentSessionBoundary`
 * so switching incidents resets all state cleanly (FR-710, S5-14 AC 3).
 */
export function IncidentLayout() {
  const { incidentId = '' } = useParams();
  return (
    <IncidentSessionBoundary incidentId={incidentId}>
      <IncidentLayoutContent incidentId={incidentId} />
    </IncidentSessionBoundary>
  );
}
