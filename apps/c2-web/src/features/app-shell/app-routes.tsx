import { Navigate, Route, Routes } from 'react-router';
import { UserAdministrationScreen } from '../administration';
import { AuthCallbackScreen, AuthGate, RequireCapability } from '../auth';
import { HomeScreen } from './home-screen';
import { IncidentLayout } from './incident-layout';
import { IncidentScreen } from './incident-screen';
import { NotFoundScreen } from './not-found-screen';
import { ShellLayout } from './shell-layout';

/**
 * Routes of the shell. `/auth/callback` completes the OIDC PKCE redirect; every other route is
 * guarded by `AuthGate` (FR-102 AC 4, FR-119 AC 2). Everything below `incidents/:incidentId`
 * belongs to an incident and gets the incident layout (EXERCISE banner, FR-217 AC 2).
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<ShellLayout />}>
        <Route path="auth/callback" element={<AuthCallbackScreen />} />
        <Route
          path="*"
          element={
            <AuthGate>
              <Routes>
                <Route
                  index
                  element={
                    <RequireCapability
                      capability="c2.view"
                      fallback={<Navigate to="/admin/users" replace />}
                    >
                      <HomeScreen />
                    </RequireCapability>
                  }
                />
                <Route
                  path="admin/users"
                  element={
                    <RequireCapability capability="users.view" fallback={<NotFoundScreen />}>
                      <UserAdministrationScreen />
                    </RequireCapability>
                  }
                />
                <Route
                  path="incidents/:incidentId"
                  element={
                    <RequireCapability capability="c2.view" fallback={<NotFoundScreen />}>
                      <IncidentLayout />
                    </RequireCapability>
                  }
                >
                  <Route index element={<IncidentScreen />} />
                  <Route path="*" element={<NotFoundScreen />} />
                </Route>
                <Route path="*" element={<NotFoundScreen />} />
              </Routes>
            </AuthGate>
          }
        />
      </Route>
    </Routes>
  );
}
