import type { DevControls, FieldCore } from '../../core';
import { useStore } from '../../core/react';
import {
  getDevClockSkewState,
  setSimulatedClockSkewSec,
  SIMULATED_CLOCK_SKEW_SEC,
} from './dev-clock-skew';
import styles from './dev-panel.module.css';

/** The marker that `scripts/check-dev-panel.ts` looks for in a production build (it must not be there). */
export const DEV_PANEL_MARKER = 'sar-dev-panel';

const SPEEDS = [1, 5, 20] as const;
const JOIN_ANSWERS = ['joined', 'pending-approval', 'awaiting-team'] as const;
const HIDDEN_MS = 30_000;

/** The controls and the live stores of the developer panel. */
export function DevControlsView({ core, dev }: { core: FieldCore; dev: DevControls }) {
  const state = useStore(dev.state);
  const clockSkew = useStore(getDevClockSkewState());
  const clockSkewed = clockSkew.skewSec !== null;
  const stores = {
    session: useStore(core.stores.session),
    incidents: useStore(core.stores.incidents),
    participation: useStore(core.stores.participation),
    collection: useStore(core.stores.collection),
    link: useStore(core.stores.link),
    outbox: useStore(core.stores.outbox),
    downlink: useStore(core.stores.downlink),
    teamAlerts: useStore(core.stores.teamAlerts),
    mapData: useStore(core.stores.mapData),
    readiness: useStore(core.stores.readiness),
  };
  return (
    <main id={DEV_PANEL_MARKER} className={styles.panel}>
      <h1>Developer panel</h1>
      <section className={styles.group} aria-label="Fixture events">
        <h2>Fixture events</h2>
        {dev.events.map((event) => (
          <button key={event.id} type="button" onClick={() => dev.trigger(event.id)}>
            {`${event.id} (${event.trigger}) ×${state.fired[event.id] ?? 0}`}
          </button>
        ))}
      </section>
      <section className={styles.group} aria-label="Device and network">
        <h2>Device and network</h2>
        <button
          type="button"
          aria-pressed={state.networkLost}
          onClick={() => dev.setNetworkLost(!state.networkLost)}
        >
          {state.networkLost ? 'Restore network' : 'Lose network'}
        </button>
        <button type="button" disabled={state.hidden} onClick={() => dev.simulateHidden(HIDDEN_MS)}>
          Hide the page for 30 s
        </button>
        <button
          type="button"
          aria-pressed={clockSkewed}
          onClick={() => setSimulatedClockSkewSec(clockSkewed ? null : SIMULATED_CLOCK_SKEW_SEC)}
        >
          {clockSkewed ? 'Clear clock skew' : 'Simulate clock skew (+2 min)'}
        </button>
        {SPEEDS.map((speed) => (
          <button
            key={speed}
            type="button"
            aria-pressed={state.clockSpeed === speed}
            onClick={() => dev.setClockSpeed(speed)}
          >
            {`Clock ${speed}×`}
          </button>
        ))}
        {JOIN_ANSWERS.map((answer) => (
          <button key={answer} type="button" onClick={() => dev.setJoinAnswer(answer)}>
            {`Next join: ${answer}`}
          </button>
        ))}
        <button
          type="button"
          onClick={() => void core.signIn().then(() => core.refreshIncidents())}
        >
          Sign in (fixture user)
        </button>
        <button type="button" onClick={() => void core.enableLocation()}>
          Enable location
        </button>
        <button type="button" onClick={() => void core.enableSound()}>
          Enable sound
        </button>
        <button type="button" onClick={() => core.acknowledgeKeepOpen()}>
          Acknowledge keep open
        </button>
      </section>
      <section className={styles.group} aria-label="Server">
        <h2>Server</h2>
        <p>{`Accepted reports: ${state.serverAcceptedReports} · queued messages: ${state.serverQueuedMessages}`}</p>
      </section>
      {Object.entries(stores).map(([name, snapshot]) => (
        <details key={name} className={styles.store}>
          <summary>{name}</summary>
          <pre>{JSON.stringify(snapshot, null, 2)}</pre>
        </details>
      ))}
    </main>
  );
}
