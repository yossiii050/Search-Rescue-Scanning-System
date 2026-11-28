import { IncidentListScreen } from '../incidents';
import { LocationPickerMap } from './location-picker-map';

/**
 * Home screen showing the C2 incident list (FR-216) and "New incident" workflow (FR-201).
 * Not an incident screen, so the EXERCISE banner is never shown here (FR-217 AC 2).
 */
export function HomeScreen() {
  return (
    <IncidentListScreen
      renderMapPicker={(props) => <LocationPickerMap point={props.point} onPick={props.onPick} />}
    />
  );
}
