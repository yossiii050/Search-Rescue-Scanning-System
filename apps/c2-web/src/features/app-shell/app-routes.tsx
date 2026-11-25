import { Route, Routes } from 'react-router';
import { HomeScreen } from './home-screen';
import { IncidentLayout } from './incident-layout';
import { IncidentScreen } from './incident-screen';
import { NotFoundScreen } from './not-found-screen';
import { ShellLayout } from './shell-layout';

/**
 * Routes of the shell. Everything below `incidents/:incidentId` belongs to an incident and gets the
 * incident layout (EXERCISE banner); the list, and not-found screens do not (FR-217 AC 2).
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<ShellLayout />}>
        <Route index element={<HomeScreen />} />
        <Route path="incidents/:incidentId" element={<IncidentLayout />}>
          <Route index element={<IncidentScreen />} />
          <Route path="*" element={<NotFoundScreen />} />
        </Route>
        <Route path="*" element={<NotFoundScreen />} />
      </Route>
    </Routes>
  );
}
