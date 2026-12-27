import { lazy, Suspense, type ReactElement } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { IncidentsScreen, JoinScreen, SignInScreen, WaitingScreen } from '../features/onboarding';
import { CheckedOutScreen } from '../features/checkout';
import { DisconnectedScreen } from '../features/messages';
import { ReadinessScreen } from '../features/readiness';
import { FieldScreen } from '../features/field';
import { TeamAlertsScreen, TeamScreen } from '../features/team';
import { SubjectsScreen } from '../features/subjects';
import { AppFrame } from './app-frame';
import { DevCoreProvider } from './dev/dev-core-provider';
import { LanguageSwitch } from './language-switch';
import { PlaceholderScreen } from './placeholder-screen';
import { SignOut } from './sign-out';
import { HOME_PATH, SCREENS, type ScreenId } from './screens';

// The developer panel exists in dev builds only: in a production build `import.meta.env.DEV` is false, the
// branch is removed, and the panel's chunk is never emitted (`scripts/check-dev-panel.ts` checks `dist/`).
const DevPanel = import.meta.env.DEV
  ? lazy(() => import('./dev/dev-panel').then((m) => ({ default: m.DevPanel })))
  : null;

// The primitive gallery (S8-20) follows the same dev-only pattern.
const GalleryScreen = import.meta.env.DEV
  ? lazy(() => import('./dev/gallery').then((m) => ({ default: m.GalleryScreen })))
  : null;

// A full-screen map preview (S8-22): lets the developer panel drive the map before S8-24 wires it.
const DevFieldMap = import.meta.env.DEV
  ? lazy(() => import('../map').then((m) => ({ default: m.FieldMap })))
  : null;

/** The built features; the rest stay placeholders until their sprint-08 task lands. */
const SCREEN_ELEMENTS: Partial<Record<ScreenId, ReactElement>> = {
  signIn: <SignInScreen />,
  incidents: <IncidentsScreen />,
  join: <JoinScreen />,
  waiting: <WaitingScreen />,
  readiness: <ReadinessScreen />,
  // The field screen covers the header, so it shows the same controls in its sheet.
  field: (
    <FieldScreen
      account={
        <>
          <LanguageSwitch />
          <SignOut />
        </>
      }
    />
  ),
  disconnected: <DisconnectedScreen />,
  checkedOut: <CheckedOutScreen />,
};

/** The routes of every screen of the field app (the router itself is created by the caller). */
export function AppRoutes() {
  const routes = (
    <Routes>
      <Route element={<AppFrame />}>
        <Route index element={<Navigate to={HOME_PATH} replace />} />
        {SCREENS.map((screen) => (
          <Route
            key={screen.id}
            path={screen.path}
            element={SCREEN_ELEMENTS[screen.id] ?? <PlaceholderScreen id={screen.id} />}
          />
        ))}
        <Route path="/team" element={<TeamScreen />} />
        <Route path="/team/alerts" element={<TeamAlertsScreen />} />
        <Route path="/subjects" element={<SubjectsScreen />} />
        {DevPanel && (
          <Route
            path="/__dev"
            element={
              <Suspense fallback={null}>
                <DevPanel />
              </Suspense>
            }
          />
        )}
        {GalleryScreen && (
          <Route
            path="/__gallery"
            element={
              <Suspense fallback={null}>
                <GalleryScreen />
              </Suspense>
            }
          />
        )}
        {DevFieldMap && (
          <Route
            path="/__map"
            element={
              <Suspense fallback={null}>
                <div style={{ position: 'fixed', inset: 0 }}>
                  <DevFieldMap />
                </div>
              </Suspense>
            }
          />
        )}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
  return import.meta.env.DEV ? <DevCoreProvider>{routes}</DevCoreProvider> : routes;
}
