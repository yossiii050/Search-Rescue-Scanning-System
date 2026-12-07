import { lazy, Suspense, type ReactElement } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { IncidentsScreen, JoinScreen, SignInScreen, WaitingScreen } from '../features/onboarding';
import { AppFrame } from './app-frame';
import { PlaceholderScreen } from './placeholder-screen';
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

/** The built features; the rest stay placeholders until their sprint-08 task lands. */
const SCREEN_ELEMENTS: Partial<Record<ScreenId, ReactElement>> = {
  signIn: <SignInScreen />,
  incidents: <IncidentsScreen />,
  join: <JoinScreen />,
  waiting: <WaitingScreen />,
};

/** The routes of every screen of the field app (the router itself is created by the caller). */
export function AppRoutes() {
  return (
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
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
