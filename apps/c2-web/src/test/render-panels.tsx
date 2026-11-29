import type { Team } from '@sar/contracts';
import type { ReactElement } from 'react';
import { IncidentStoreProvider, type Participant } from '../features/incident-state';
import { NowProvider } from '../shared/lib/use-now';
import { createUiStore, UiStateProvider } from '../shared/ui-state/ui-state';
import { createManualClock, type ManualClock } from './manual-clock';
import { renderWithLocale } from './render-with-locale';
import { createStaticIncidentStore } from './static-incident-store';

/** Render panel components with a fixed incident state, a UI store, and a clock the test moves by hand. */
export function renderPanels(
  ui: ReactElement,
  options: {
    participants?: readonly Participant[];
    teams?: readonly Team[];
    lang?: string;
    clock?: ManualClock;
  } = {},
) {
  const uiStore = createUiStore();
  const clock = options.clock ?? createManualClock(Date.parse('2026-11-25T08:16:00.000Z'));
  const view = renderWithLocale(
    <IncidentStoreProvider
      incidentStore={createStaticIncidentStore(
        'exercise',
        'x',
        options.participants ?? [],
        options.teams ?? [],
      )}
    >
      <UiStateProvider uiStore={uiStore}>
        <NowProvider clock={clock}>{ui}</NowProvider>
      </UiStateProvider>
    </IncidentStoreProvider>,
    options.lang ? { lang: options.lang } : {},
  );
  return { ...view, uiStore, clock };
}
