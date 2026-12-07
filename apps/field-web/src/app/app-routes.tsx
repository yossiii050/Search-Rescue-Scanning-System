import { Navigate, Route, Routes } from 'react-router';
import { AppFrame } from './app-frame';
import { PlaceholderScreen } from './placeholder-screen';
import { HOME_PATH, SCREENS } from './screens';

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
            element={<PlaceholderScreen id={screen.id} />}
          />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
